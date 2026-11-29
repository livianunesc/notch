import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server.js';
import { report } from '../exam.js';

const minute = 60_000;
const day = 24 * 60 * minute;
const initialTime = Date.parse('2026-11-28T23:55:00-03:00');
const fromManifest = JSON.parse(await readFile(new URL('../catalog/manifest.json', import.meta.url)));
const exam = 'enem-2024-dia-2';

async function sandbox(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'notch-study-'));
  const outbox = [];
  let now = initialTime;
  const server = await createApp({ ...options, directory, clock: () => now, mailer: {
    origin: 'http://localhost', async send(message) { outbox.push(message); }
  } });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  function client() {
    const cookies = new Map();
    return async function request(path, method = 'GET', input, expected = 200) {
      const headers = { cookie: [...cookies].map(([key, value]) => key + '=' + value).join('; ') };
      let body;
      if (input instanceof Blob) body = input;
      else if (input !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(input);
      }
      const response = await fetch(base + '/api/' + path, { method, headers, body });
      for (const cookie of response.headers.getSetCookie()) {
        const [name, value] = cookie.split(';')[0].split('=');
        cookies.set(name, value);
      }
      const type = response.headers.get('content-type');
      const value = type?.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, expected, path + ' · ' + JSON.stringify(value).slice(0, 400));
      return value;
    };
  }
  return { client, advance: amount => { now += amount; return now; }, outbox, currentTime: () => now, directory };
}

function answer(attempt, answers = {}) {
  return { answers, marked: [], essay: '', current: attempt.questions[0].id, revision: attempt.revision };
}

function register(request, name) {
  return request('auth/register', 'POST', { name, email: name.toLowerCase() + '@example.test', password: 'notch-2026-teste' });
}

const emptySheet = { paper: 'grid', strokes: [], highlights: {}, textHighlights: {}, eliminated: [], guess: false, note: '' };
const drawing = { tool: 'pen', color: '#1d59bb', width: .025, points: [.2, .3, .4, .5] };

test('treino real, replay idempotente, rascunho selado e transferência do visitante', async t => {
  const { client, advance } = await sandbox(t);
  const request = client();
  const rival = client();
  const bank = await request('question-bank?institution=Inep&year=2024&topic=Função+afim&workout=count');
  assert.equal(bank.total, 2);
  assert.equal(bank.preview.count, 2);
  assert.equal(bank.coverage.total, 1795);
  assert.equal(bank.coverage.objective, 1646);
  assert.equal(bank.coverage.objective - bank.coverage.structured, 437);
  assert.equal(bank.coverage.reviewed, 12);
  await request('question-bank/favorites', 'POST', { ...bank.rows[0], saved: true });
  const attempt = await request('question-bank/start', 'POST', { filters: bank.filters, selection: bank.preview.selection });
  assert.equal(attempt.questions.length, 2);
  assert.equal(attempt.questions[0].source.examId, exam);
  assert.ok(attempt.questions.every(row => !('key' in row)));
  const [first] = attempt.questions;
  const start = attempt.started;
  const events = [
    { kind: 'visit', seq: 0, questionId: first.id, at: start },
    { kind: 'selection', seq: 1, questionId: first.id, at: start + 100, value: 'A' },
    { kind: 'selection', seq: 2, questionId: first.id, at: start + 200, value: 'C' },
    { kind: 'selection', seq: 3, questionId: first.id, at: start + 300, value: 'B' },
    { kind: 'selection', seq: 4, questionId: first.id, at: start + 400, value: 'B' },
    { kind: 'clear', seq: 5, questionId: first.id, at: start + 500 },
    { kind: 'span', seq: 6, questionId: first.id, at: start + 900, from: start, value: 'visible' }
  ].map(row => ({ tab: 'tab-test-1', ...row }));
  advance(1000);
  assert.equal((await request('attempts/' + attempt.id + '/events', 'POST', { events })).accepted, events.length);
  assert.equal((await request('attempts/' + attempt.id + '/events', 'POST', { events })).accepted, 0);
  await request('attempts/' + attempt.id + '/events', 'POST', {
    events: [{ ...events.at(-1), tab: 'tab-test-2', at: start + 1000 }]
  });
  const notePath = 'attempts/' + attempt.id + '/annotations/' + first.id;
  const state = { ...emptySheet, strokes: [drawing], note: 'privada' };
  await request(notePath, 'PATCH', { revision: 0, state });
  await request(notePath, 'PATCH', { revision: 0, state: emptySheet }, 409);
  await rival(notePath, 'GET', undefined, 404);
  const finished = await request('attempts/' + attempt.id + '/finish', 'POST', answer(attempt));
  assert.equal(finished.result.overall.total, 2);
  assert.equal(finished.result.overall.blank, 2);
  const insights = await request('attempts/' + attempt.id + '/insights');
  assert.equal(insights.time.visibleMs, 1000);
  assert.deepEqual(insights.questions[0], { id: first.id, visits: 1, visibleMs: 1000, changes: 2, clears: 1, finalAnswer: null });
  await request('attempts/' + attempt.id + '/replay-open', 'POST', {});
  await request(notePath, 'PATCH', { revision: 1, state: emptySheet }, 409);
  await register(request, 'Viajante');
  assert.equal((await request(notePath)).state.note, 'privada');
  assert.equal((await request('question-bank?state=saved')).total, 1);
  const clean = await request('attempts/' + attempt.id + '/restart', 'POST', {});
  assert.equal((await request('attempts/' + clean.id + '/annotations/' + first.id)).revision, 0);
  assert.equal(clean.questions.length, 2);
});

test('sala sincronizada, convites e privacidade do resultado em dois contextos', async t => {
  const { client, advance, currentTime } = await sandbox(t);
  const host = client();
  const friend = client();
  const outsider = client();
  await register(host, 'Heloisa');
  await register(friend, 'Fabio');
  const code = (await host('friends')).code;
  const pending = await friend('friends/request', 'POST', { code });
  assert.equal(pending.outgoing.length, 1);
  const incoming = (await host('friends')).incoming[0];
  await host('friends/' + incoming.handle + '/accept', 'POST', {});
  const group = await host('community/groups', 'POST', { name: 'Estação de estudos' });
  const room = await host('community/groups/' + group.id + '/rooms', 'POST', {
    examId: exam, kind: 'short', count: 4, duration: 15, invitees: [incoming.handle],
    startsAt: currentTime() + minute, timeZone: 'America/Sao_Paulo'
  });
  const endpoint = 'community/rooms/' + room.id;
  await outsider(endpoint, 'GET', undefined, 401);
  assert.equal((await friend('community')).invitations[0].count, 4);
  await friend(endpoint + '/respond', 'POST', { status: 'accepted' });
  assert.equal((await friend('agenda/summary')).next.href, room.href);
  await friend(endpoint + '/ready', 'POST', {});
  assert.equal((await host(endpoint)).state, 'waiting');
  advance(minute + 28_000);
  const first = await host(endpoint + '/start', 'POST', {});
  const second = await friend(endpoint + '/start', 'POST', {});
  assert.notEqual(first.id, second.id);
  const ownAttempt = await host('attempts/' + first.id);
  const otherAttempt = await friend('attempts/' + second.id);
  assert.equal(ownAttempt.deadline, otherAttempt.deadline);
  assert.equal(ownAttempt.questions.length, 4);
  assert.equal(ownAttempt.deadline - currentTime(), 15 * minute - 28_000);
  const q = ownAttempt.questions[0].id;
  await host('attempts/' + first.id + '/annotations/' + q, 'PATCH', { revision: 0, state: { ...emptySheet, strokes: [drawing], note: 'privada' } });
  await friend('attempts/' + first.id + '/annotations/' + q, 'GET', undefined, 404);
  const delivered = await host('attempts/' + first.id + '/finish', 'POST', answer(ownAttempt, { [q]: 'A' }));
  assert.equal(delivered.result, null);
  assert.equal(delivered.awaitingRoom, true);
  await host('attempts/' + first.id + '/insights', 'GET', undefined, 409);
  assert.equal((await host('question-bank?state=answered')).total, 0);
  assert.equal((await host(endpoint)).report, null);
  await friend('attempts/' + second.id + '/finish', 'POST', answer(otherAttempt, { [q]: 'A' }));
  const collective = (await host(endpoint)).report;
  assert.deepEqual(collective.standings.map(item => item.place), [1, 1]);
  assert.equal(collective.standings[0].total, 4);
  assert.equal((await host('attempts/' + first.id)).result.overall.total, 4);
  await host(endpoint + '/drawings', 'POST', { questionId: q });
  const shared = (await friend(endpoint)).report.drawings[0].drawing;
  assert.deepEqual(shared.strokes, [drawing]);
  assert.equal('note' in shared, false);
});

test('confirmação editorial, agenda local e recuperação por e-mail de uso único', async t => {
  const { client, advance, outbox, currentTime } = await sandbox(t);
  const request = client();
  const another = client();
  await register(request, 'Estudante');
  await request('auth/email/verify/request', 'POST', {});
  await request('auth/email/verify/request', 'POST', {});
  assert.equal(outbox.length, 1);
  const tokenFrom = message => message.text.match(/token=([\w-]{43})/)[1];
  await another('auth/email/verify/complete', 'POST', { token: tokenFrom(outbox[0]) });
  await another('auth/email/verify/complete', 'POST', { token: tokenFrom(outbox[0]) }, 401);
  assert.equal((await request('auth/email')).verified, true);

  const bank = await request('question-bank?institution=Inep&year=2024&topic=Função+afim&difficulty=Fácil&workout=count');
  const short = await request('question-bank/start', 'POST', { filters: bank.filters, selection: bank.preview.selection });
  const original = fromManifest.find(row => row.id === exam).questions.find(row => row.id === short.questions[0].source.questionId);
  await request('attempts/' + short.id + '/finish', 'POST', answer(short, { '1': original.key === 'A' ? 'B' : 'A' }));
  assert.equal((await request('agenda/summary?tz=America%2FSao_Paulo')).streak.activeDays, 1);
  advance(10 * minute);
  const notebook = await request('revision/items?subject=Matem%C3%A1tica');
  const entry = notebook.entries.find(row => row.question.id === original.id);
  assert.equal(entry.state, 'pending');
  const review = await request('revision/sessions', 'POST', { subject: 'Matemática', selection: 'manual', ids: [entry.id], mode: 'stopwatch' });
  const saved = await request('revision/sessions/' + review.id, 'PATCH', {
    current: entry.id, version: review.version, answers: { [entry.id]: original.key }, marked: []
  });
  await request('revision/sessions/' + review.id + '/action', 'POST', { action: 'finish', version: saved.version });
  const confirmation = 'revision/confirmations/' + entry.id;
  const offer = await request(confirmation);
  assert.equal(offer.status, 'offer');
  assert.equal((await request('agenda/summary')).streak.current, 2);
  await request(confirmation + '/open', 'POST', {}, 409);
  const scheduled = await request(confirmation + '/schedule', 'POST', {});
  assert.equal(scheduled.status, 'scheduled');
  assert.equal((await request('agenda/summary')).next.href, scheduled.href);
  advance(scheduled.startsAt - currentTime() + minute);
  const open = await request(confirmation + '/open', 'POST', {});
  assert.notEqual(open.item.question.id, original.id);
  assert.equal('key' in open.item, false);
  const equivalent = fromManifest.find(row => row.id === open.item.exam.id).questions.find(row => row.id === open.item.question.id);
  const confirmed = await request(confirmation + '/answer', 'POST', { mark: equivalent.key });
  assert.equal(confirmed.status, 'confirmed');
  assert.equal((await request('revision/items?subject=Matem%C3%A1tica')).entries.find(row => row.id === entry.id).state, 'confirmed');
  const image = new Blob([await readFile(new URL('../public/astronauta.webp', import.meta.url))], { type: 'image/webp' });
  const { url } = await request('profile/media/avatar', 'PUT', image);
  await another(url.slice(5), 'GET', undefined, 404);
  const profile = await request('profile', 'PATCH', { awardPins: ['new-question-confirmed'], visibility: { avatar: true, awards: true } });
  assert.equal(profile.publicProfile.awards[0].kind, 'new-question-confirmed');
  assert.ok((await another(url.slice(5))).length > 0);
  await request('profile/media/avatar', 'PUT', new Blob(['teste'], { type: 'image/webp' }), 422);
  advance(2 * day);
  assert.equal((await request('agenda/summary')).streak.current, 0);
  await another('auth/email/reset/request', 'POST', { email: 'estudante@example.test' });
  assert.equal(outbox.length, 2);
  const input = { token: tokenFrom(outbox[1]), password: 'nova-senha-2026' };
  await another('auth/email/reset/complete', 'POST', input);
  await another('auth/email/reset/complete', 'POST', input, 401);
  assert.equal((await request('auth/session')).user, null);
  await request('auth/login', 'POST', { email: 'estudante@example.test', password: input.password });
});


test('relatório soma 63 acertos, 18 erros e 9 brancos sobre 90 válidas', () => {
  const questions = Array.from({ length: 92 }, (_, index) => ({ id: String(index), key: index < 90 ? 'A' : 'X', area: 'Matemática' }));
  const answers = Object.fromEntries(questions.slice(0, 81).map((row, index) => [row.id, index < 63 ? 'A' : 'B']));
  const { overall } = report(questions, answers);
  assert.deepEqual(overall, { correct: 63, wrong: 18, blank: 9, invalid: 2, total: 90 });
  assert.equal(100 * overall.correct / overall.total, 70);
});

test('agenda invalida o lembrete antigo, entrega uma vez e cancela a fila', async t => {
  const calls = [];
  const push = { publicKey: 'teste', async send(subscription, message) { calls.push({ subscription, message }); } };
  const { client, advance } = await sandbox(t, { push });
  const request = client();
  await request('agenda?tz=America%2FSao_Paulo');
  await request('notifications/push', 'POST', {
    endpoint: 'https://fcm.googleapis.com/test/notch',
    keys: { p256dh: Buffer.alloc(65, 2).toString('base64url'), auth: Buffer.alloc(16, 3).toString('base64url') }
  });
  const task = { type: 'task', title: 'Revisar amanhã', localStart: '2026-11-29T00:30',
    timeZone: 'America/Sao_Paulo', duration: 30, lead: 10 };
  const { event } = await request('agenda', 'POST', task);
  await request('agenda/' + event.id, 'PUT', { ...task, localStart: '2026-11-29T01:30' });
  advance(27 * minute);
  assert.equal((await request('notifications')).notifications.length, 0);
  advance(60 * minute);
  await request('notifications');
  await request('notifications');
  assert.equal(calls.length, 1);
  await request('agenda/' + event.id, 'PATCH', { status: 'canceled' });
  assert.equal((await request('notifications')).notifications.length, 0);
});
