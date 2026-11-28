import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAuth } from '../auth.js';
import { createProfileRanking } from '../profile-ranking.js';

function openStore({ moderationToken = null } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE attempts (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, exam_id TEXT NOT NULL, mode TEXT NOT NULL,
      started INTEGER NOT NULL, deadline INTEGER NOT NULL, finished INTEGER,
      paused_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE exams (id TEXT PRIMARY KEY, owner TEXT NOT NULL, meta TEXT NOT NULL);
  `);
  const clock = () => Date.UTC(2026, 10, 28, 12);
  const auth = createAuth(db, clock);
  const profiles = createProfileRanking(db, { clock, moderationToken });
  return { db, clock, auth, profiles };
}

test('ranking compartilha a melhor nota por sessão, empates e retificações; perfis protegem campos privados', async () => {
  const { db, clock, profiles } = openStore();
  try {
    const add = db.prepare('INSERT INTO auth_users VALUES(?,?,?,?,?)');
    const ana = { id: 'account:ana', name: 'Ana da Silva', email: 'ana@example.test' };
    const bia = { id: 'account:bia', name: 'Bia Melo', email: 'bia@example.test' };
    for (const person of [ana, bia,
      { id: 'account:cleo', name: 'Cléo', email: 'cleo@example.test' },
      { id: 'account:sem-pontos', name: 'Pessoa sem pontos', email: 'zero@example.test' }]) {
      add.run(person.id, person.name, person.email, Buffer.alloc(16), Buffer.alloc(64));
    }

    const exams = [
      { id: 'azul', owner: '@official', meta: { institution: 'Inep', exam: 'ENEM', year: 2024, edition: 'Regular', phase: 'Aplicação regular', day: 1, version: 'Azul', duration: 330 } },
      { id: 'rosa', owner: '@official', meta: { institution: 'Inep', exam: 'ENEM', year: 2024, edition: 'Regular', phase: 'Aplicação regular', day: 1, version: 'Rosa', duration: 330 } },
      { id: 'dia-2', owner: '@official', meta: { institution: 'Inep', exam: 'ENEM', year: 2024, edition: 'Regular', phase: 'Aplicação regular', day: 2, version: 'Azul', duration: 300 } },
      { id: 'prova-propria', owner: ana.id, meta: { institution: 'FUVEST', exam: 'FUVEST', year: 2023, phase: 'Primeira fase', day: 1, duration: 120 } }
    ];
    const insertExam = db.prepare('INSERT INTO exams VALUES(?,?,?)');
    for (const exam of exams) insertExam.run(exam.id, exam.owner, JSON.stringify(exam.meta));
    const insertAttempt = db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?)');
    const result = (correct, total = 90, blank = 0) => ({
      overall: { correct, total, blank, wrong: total - correct - blank, invalid: 0 },
      areas: { Matemática: { correct, total, blank, wrong: total - correct - blank, invalid: 0 } }
    });
    function enter(id, owner, exam, correct, minutes, mode = 'timed', blank = 0) {
      const finished = clock() + minutes * 60_000;
      const started = finished - minutes * 60_000;
      const attempt = { id, owner, exam_id: exam.id, mode, started, deadline: started + exam.meta.duration * 60_000, finished, paused_ms: 0, key_version: '1' };
      insertAttempt.run(id, owner, exam.id, mode, started, attempt.deadline, finished, 0);
      profiles.recordResult(attempt, exam, result(correct, 90, blank));
      return attempt;
    }
    enter('ana-azul', ana.id, exams[0], 63, 20);
    const better = enter('ana-rosa', ana.id, exams[1], 72, 30);
    enter('ana-dia2', ana.id, exams[2], 54, 40);
    enter('bia-azul', bia.id, exams[0], 81, 45);
    enter('cleo-azul', 'account:cleo', exams[0], 81, 44);
    enter('ana-livre', ana.id, exams[1], 90, 60, 'free', 0);
    enter('ana-propria', ana.id, exams[3], 90, 90);
    enter('anonima', 'guest', exams[0], 90, 10);

    async function api(path, account, input) {
      const url = new URL(path, 'http://localhost');
      let response;
      assert.equal(await profiles.handle({
        method: input === undefined ? 'GET' : 'PATCH', path: url.pathname, searchParams: url.searchParams,
        account, readJson: async () => input, send: value => { response = value; }
      }), true);
      return response;
    }

    assert.equal((await api('/api/ranking?limit=2')).total, 4);
    const ranking = await api('/api/ranking?limit=2', bia);
    assert.deepEqual(ranking.rows.map(row => [row.position, row.points]), [[1, 140], [2, 90]]);
    assert.equal(ranking.mine.position, 2);
    assert.equal(ranking.nearby.length, 4);
    assert.deepEqual((await api('/api/ranking?limit=2&page=2')).rows.map(row => [row.position, row.points]), [[2, 90], [4, 0]]);
    assert.deepEqual((await api('/api/ranking?institution=Inep&day=1')).rows.map(row => row.points), [90, 90, 80, 0]);
    assert.deepEqual((await api('/api/ranking?mode=free')).rows.map(row => row.points), [0, 0, 0, 0]);
    const deliveries = await api('/api/ranking/results?institution=Inep&year=2024&limit=3');
    assert.equal(deliveries.total, 6);
    assert.equal(deliveries.rows.length, 3);
    assert.equal(deliveries.rows[0].mode, 'free');
    assert.equal(deliveries.rows[0].repeated, true);
    assert.ok(!JSON.stringify(deliveries).includes(ana.email));

    await assert.rejects(api('/api/profile'), { status: 401 });
    const profile = await api('/api/profile', ana, {
      nickname: 'AnaNotas', bio: 'Texto só meu', goalNote: 'Minha meta', avatar: 'livro',
      institutions: ['Inep', 'Comvest'], goal: { institution: 'Inep', area: 'matematica', metric: 'percent', target: 85 },
      visibility: { goal: true, institutions: true, records: true },
      pins: [{ attemptId: better.id, metric: 'time' }]
    });
    assert.equal(profile.history.length, 5);
    assert.equal(profile.history.find(row => row.id === better.id).repeated, true);
    assert.equal(profile.records.some(row => row.attemptId === 'ana-azul' && row.metric === 'time'), false);
    assert.equal(profile.progress.value, 100);
    assert.equal(profile.publicProfile.bio, '');
    assert.equal(profile.publicProfile.goalNote, 'Minha meta');
    assert.deepEqual(profile.publicProfile.institutions, ['Inep', 'Comvest']);
    assert.equal(profile.publicProfile.records[0].value, 30 * 60_000);
    assert.equal(profile.publicProfile.records[0].attemptId, undefined);
    assert.ok(!JSON.stringify(profile.publicProfile).includes(ana.email));
    const publicPath = '/api/profiles/' + profile.profile.handle;
    assert.deepEqual((await api(publicPath)).profile, profile.publicProfile);
    await assert.rejects(api('/api/profile', bia, { nickname: 'ananotas' }), { status: 409 });
    await assert.rejects(api('/api/profile', bia, { pins: [{ attemptId: better.id, metric: 'time' }] }), { status: 400 });

    const breakdown = await api('/api/ranking/' + profile.profile.handle);
    assert.deepEqual(breakdown.breakdown.map(row => row.points), [60, 80]);
    assert.equal(breakdown.student.sessions, 2);
    const corrected = { ...better, key_version: '2' };
    profiles.recordResult(corrected, exams[1], result(45));
    profiles.recordResult(corrected, exams[1], result(45));
    const revisions = db.prepare('SELECT key_version FROM notch_result_revisions WHERE attempt_id=? ORDER BY id').all(better.id);
    assert.deepEqual(revisions.map(row => row.key_version), ['1', '2']);
    assert.equal((await api('/api/ranking', ana)).mine.points, 130);
    assert.equal((await api('/api/profile', ana)).profile.pins.length, 0);
    await api('/api/profile', ana, { visibility: { discoverable: false } });
    await assert.rejects(api(publicPath), { status: 404 });
    assert.equal((await api('/api/ranking', ana)).mine.nickname, profile.profile.handle);
  } finally { db.close(); }
});

test('recuperação só emite código com a senha atual, consome uma vez e revoga as sessões', async () => {
  const { db, auth } = openStore();
  try {
    function request(cookie = '') {
      const headers = {};
      return {
        req: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
        res: { getHeader: name => headers[name], setHeader: (name, value) => { headers[name] = value; } }
      };
    }
    const signup = request();
    const guest = auth.requestIdentity(signup.req, signup.res);
    const old = { name: 'Ana', email: 'ana@example.test', password: 'senha-antiga', claimGuest: false };
    await auth.signIn(signup.req, signup.res, guest, old, true);
    const cookies = signup.res.getHeader('Set-Cookie').map(value => value.split(';', 1)[0]).join('; ');
    const session = request(cookies);
    const identity = auth.requestIdentity(session.req, session.res);
    assert.equal(guest.guest, identity.guest);
    assert.deepEqual(auth.recoveryStatus(identity), { configured: false });
    await assert.rejects(auth.recoveryCode(session.req, identity, { password: 'senha-incorreta' }), { status: 401 });
    const { code } = await auth.recoveryCode(session.req, identity, old);
    assert.match(code, /^(?:[A-F\d]{4}-){7}[A-F\d]{4}$/);
    assert.deepEqual(auth.recoveryStatus(identity), { configured: true });
    const reset = request();
    const resetIdentity = auth.requestIdentity(reset.req, reset.res);
    const input = { email: old.email, password: 'senha-nova-segura', code };
    assert.deepEqual(await auth.resetPassword(reset.req, reset.res, resetIdentity, input), { user: null });
    assert.equal(auth.requestIdentity(session.req, session.res).account, undefined);
    await assert.rejects(auth.resetPassword(reset.req, reset.res, resetIdentity, input), { status: 401 });
    await assert.rejects(auth.signIn(reset.req, reset.res, resetIdentity, old, false), { status: 401 });
    assert.deepEqual(await auth.signIn(reset.req, reset.res, resetIdentity, input, false), { user: { name: old.name, email: old.email } });
  } finally { db.close(); }
});

test('moderação remove apenas conteúdo público e audita o motivo sem apagar o perfil privado', async () => {
  const { db, profiles, clock } = openStore({ moderationToken: 'segredo-test-only' });
  try {
    const account = { id: 'account:ana', name: 'Ana', email: 'ana@example.test' };
    db.prepare('INSERT INTO auth_users VALUES(?,?,?,?,?)').run(account.id, account.name, account.email, Buffer.alloc(16), Buffer.alloc(64));
    const exam = { id: 'azul', owner: '@official', meta: { institution: 'Inep', exam: 'ENEM', year: 2024, day: 1, duration: 330 } };
    db.prepare('INSERT INTO exams VALUES(?,?,?)').run(exam.id, exam.owner, JSON.stringify(exam.meta));
    const attempt = { id: 'real', owner: account.id, exam_id: exam.id, mode: 'timed', started: clock() - 60_000,
      finished: clock(), deadline: clock() + 60_000 };
    db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?)').run(attempt.id, account.id, exam.id,
      attempt.mode, attempt.started, attempt.deadline, attempt.finished, 0);
    profiles.recordResult(attempt, exam, { overall: { correct: 80, total: 90, blank: 0 }, areas: {} });

    async function call(path, { method = 'GET', input, account, authorization } = {}) {
      let result;
      assert.equal(await profiles.handle({ method, path, searchParams: new URLSearchParams(), account, authorization,
        readJson: async () => input, send: value => { result = value; } }), true);
      return result;
    }

    const original = await call('/api/profile', { method: 'PATCH', account, input: {
      nickname: 'Estudante_Ana', bio: 'Uma bio pública', goalNote: 'Minha meta', visibility: { bio: true, goal: true, records: true },
      pins: [{ attemptId: attempt.id, metric: 'percent' }]
    } });
    const handle = original.profile.handle;
    const publicPath = '/api/profiles/' + handle;
    const moderatePath = publicPath + '/moderate';
    const fields = ['nickname', 'bio', 'goal', 'records'];
    const input = { fields, reason: 'Solicitação de retirada' };
    const authorization = 'Bearer segredo-test-only';
    assert.equal((await call(publicPath)).profile.records.length, 1);
    await assert.rejects(call(moderatePath, { method: 'POST', input, account }), { status: 403 });
    await assert.rejects(call(moderatePath, { method: 'POST', input, authorization: 'Bearer segredo-test-only ' }), { status: 403 });
    await assert.rejects(call(moderatePath, { method: 'POST', input: { ...input, fields: ['email'] }, authorization }), { status: 400 });
    assert.deepEqual(await call(moderatePath, { method: 'POST', input, authorization }), { handle, removed: fields });
    await call(moderatePath, { method: 'POST', input, authorization });

    const moderated = (await call(publicPath)).profile;
    assert.equal(moderated.handle, handle);
    assert.equal(moderated.nickname, handle);
    assert.equal(moderated.bio, '');
    assert.equal(moderated.goalNote, '');
    assert.deepEqual(moderated.records, []);
    assert.equal((await call('/api/ranking')).rows[0].nickname, handle);
    assert.equal((await call('/api/ranking')).rows[0].points, 88.888888889);

    const privateProfile = await call('/api/profile', { account });
    assert.equal(privateProfile.profile.bio, 'Uma bio pública');
    assert.equal(privateProfile.profile.nickname, 'Estudante_Ana');
    assert.equal(privateProfile.pinnedRecords.length, 1);
    assert.deepEqual(privateProfile.moderatedFields.sort(), [...fields].sort());
    const unchanged = await call('/api/profile', { method: 'PATCH', account, input: { nickname: 'ESTUDANTE_ANA', visibility: { bio: true } } });
    assert.equal(unchanged.publicProfile.nickname, handle);
    assert.equal(unchanged.publicProfile.bio, '');
    const updated = await call('/api/profile', { method: 'PATCH', account, input: { bio: 'Uma nova bio' } });
    assert.equal(updated.publicProfile.bio, 'Uma nova bio');
    assert.equal(updated.publicProfile.nickname, handle);
    const audit = db.prepare('SELECT field,reason,removed FROM notch_profile_removals ORDER BY field').all();
    assert.deepEqual(audit.map(row => row.field), [...fields].sort());
    assert.ok(audit.every(row => row.reason === input.reason && row.removed === clock()));

    const disabled = createProfileRanking(db, { moderationToken: '' });
    await assert.rejects(disabled.handle({ method: 'POST', path: moderatePath, authorization }), { status: 404 });
  } finally { db.close(); }
});
