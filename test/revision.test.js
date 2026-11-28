import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createRevision } from '../revision.js';
import { chalkBlocks } from '../public/revision.js';

const minute = 60_000;
const owner = 'account:ana';
const other = 'account:bia';
const meta = { exam: 'ENEM', institution: 'Inep', year: 2024, day: 2, alternatives: 'ABCDE' };
const questions = [
  { id: '1', number: 1, page: 4, area: 'Ciências da Natureza', subject: 'Biologia', key: 'A', topic: 'Ecologia' },
  { id: '2', number: 2, page: 4, area: 'Ciências da Natureza', subject: 'Química', key: 'C' },
  { id: '3', number: 3, page: 6, area: 'Matemática', key: 'X' },
  { id: '4', number: 4, page: 5, area: 'Linguagens', language: 'en', key: 'B' },
  { id: '5', number: 5, page: 5, area: 'Linguagens', language: 'es', key: 'A' },
  { id: '6', number: 6, page: 5, area: 'Linguagens', type: 'discursive', key: 'A' }
];

function harness(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE exams (id TEXT PRIMARY KEY, meta TEXT, questions TEXT);
    CREATE TABLE attempts (id TEXT PRIMARY KEY, owner TEXT, exam_id TEXT, language TEXT, finished INTEGER, answers TEXT, key_version TEXT)`);
  db.prepare('INSERT INTO exams VALUES (?,?,?)').run('enem', JSON.stringify(meta), JSON.stringify(questions));
  let now = Date.UTC(2024, 5, 17, 13);
  let revision = createRevision(db, { clock: () => now });
  function route(resource, method = 'GET', input, student = owner) {
    const url = new URL('/api/revision' + resource, 'http://localhost');
    return revision.route({ path: url.pathname, searchParams: url.searchParams, method, owner: student, input });
  }
  function attempt(id, answers = { 1: 'B', 3: 'B', 4: 'B' }, student = owner) {
    db.prepare('INSERT INTO attempts (id,owner,exam_id,language,finished,answers) VALUES (?,?,?,?,?,?)')
      .run(id, student, 'enem', 'en', now, JSON.stringify(answers));
  }
  function save(session, answer) {
    return route('/sessions/' + session.id, 'PATCH', {
      version: session.version, answers: { [session.current]: answer }, marked: [session.current], current: session.current
    });
  }
  function change(session, action) {
    return route('/sessions/' + session.id + '/action', 'POST', { version: session.version, action });
  }
  return { db, route, attempt, save, change, move: elapsed => { now += elapsed; },
    sweep: () => revision.sweep(), reinitialize: () => { revision = createRevision(db, { clock: () => now }); } };
}

test('caderno deduplica erros, isola contas e conserva a nota original após revisão', t => {
  const h = harness(t);
  h.attempt('primeira');
  h.move(minute);
  h.attempt('segunda');
  const summary = h.route('');
  assert.deepEqual(summary.subjects.map(group => [group.name, group.pending, group.blank]), [['Biologia', 1, 0], ['Química', 0, 1]]);
  assert.equal(h.route('', 'GET', undefined, other).subjects.length, 0);
  const [entry] = h.route('/items?subject=Biologia').entries;
  assert.equal(entry.wrongs, 2);
  assert.equal(entry.trail.length, 2);
  assert.equal(entry.question.key, undefined);
  assert.throws(() => h.route('/items/' + entry.id, 'PATCH', { note: 'Indevida' }, other), { status: 404 });
  assert.equal(h.route('/items/' + entry.id, 'PATCH', { note: 'Estudar cadeias alimentares.' }).note, 'Estudar cadeias alimentares.');
  const blank = h.route('/items?subject=Química&state=blank').entries[0];
  assert.equal(h.route('/items/' + blank.id, 'PATCH', { add: true }).state, 'pending');

  const start = h.route('/sessions', 'POST', { selection: 'five', mode: 'timer', minutes: 40, subject: 'Biologia' });
  assert.equal(start.items[0].key, undefined);
  assert.equal(start.items[0].previous, undefined);
  assert.throws(() => h.route('/sessions/' + start.id, 'GET', undefined, other), { status: 404 });
  const before = h.db.prepare('SELECT id,finished,answers FROM attempts ORDER BY id').all();
  const saved = h.save(start, 'A');
  const done = h.change(saved, 'finish');
  assert.equal(done.result.recovered, 1);
  assert.equal(done.items[0].previous, 'B');
  assert.equal(done.items[0].key, 'A');
  assert.deepEqual(h.change(saved, 'finish').result, done.result);
  assert.equal(h.route('/items?subject=Biologia').entries[0].state, 'recovered');
  assert.equal(h.route('').history.length, 1);
  assert.deepEqual(h.db.prepare('SELECT id,finished,answers FROM attempts ORDER BY id').all(), before);

  h.move(minute);
  h.attempt('terceira');
  h.reinitialize();
  const relapsed = h.route('/items?subject=Biologia').entries[0];
  assert.equal(relapsed.id, entry.id);
  assert.equal(relapsed.state, 'pending');
  assert.equal(relapsed.wrongs, 3);
  assert.equal(relapsed.trail.length, 4);
});

test('Timer de 40 minutos usa três marcas e encerra com a resposta confirmada', t => {
  const h = harness(t);
  h.attempt('timer-origem');
  const start = h.route('/sessions', 'POST', { mode: 'timer', minutes: 40, selection: 'all' });
  assert.deepEqual(chalkBlocks(40), [15, 15, 10]);
  assert.deepEqual(chalkBlocks(10), [10]);
  assert.equal(start.clock.remainingMs, 40 * minute);
  const saved = h.save(start, 'A');
  h.move(15 * minute - 1000);
  assert.equal(h.route('/sessions/' + saved.id).clock.remainingMs, 25 * minute + 1000);
  h.move(1000);
  assert.equal(h.route('/sessions/' + saved.id).clock.remainingMs, 25 * minute);
  h.move(15 * minute);
  assert.equal(h.route('/sessions/' + saved.id).clock.remainingMs, 10 * minute);
  h.move(20 * minute);
  h.sweep();
  const done = h.route('/sessions/' + saved.id);
  assert.equal(done.finished, start.started + 40 * minute);
  assert.equal(done.clock.focusMs, 40 * minute);
  assert.deepEqual(done.answers, saved.answers);
  assert.equal(done.result.recovered, 1);
});

test('Pomodoro conserva a questão durante o descanso e exige início explícito do foco seguinte', t => {
  const h = harness(t);
  h.attempt('pomodoro-origem');
  const start = h.route('/sessions', 'POST', { mode: 'pomodoro', focusMinutes: 25, restMinutes: 5, cycles: 2 });
  assert.deepEqual(chalkBlocks(25), [15, 10]);
  h.move(25 * minute);
  const rest = h.route('/sessions/' + start.id);
  assert.equal(rest.clock.phase, 'rest');
  assert.equal(rest.clock.remainingMs, 5 * minute);
  assert.throws(() => h.save(rest, 'A'), { status: 409 });
  h.move(10 * minute);
  const ready = h.route('/sessions/' + start.id);
  assert.equal(ready.clock.phase, 'ready');
  assert.equal(ready.clock.focusMs, 25 * minute);
  assert.equal(ready.current, start.current);
  const next = h.change(ready, 'next');
  assert.equal(next.clock.cycle, 2);
  assert.equal(next.clock.remainingMs, 25 * minute);
  h.move(25 * minute);
  const done = h.route('/sessions/' + start.id);
  assert.equal(done.clock.focusMs, 50 * minute);
  assert.equal(done.clock.phase, 'finished');
  assert.equal(done.result.recovered, 0);
  assert.equal(h.route('/items?subject=Biologia').entries[0].state, 'pending');
});

test('Cronômetro conta só os 38 minutos de foco após pausa e recarga', t => {
  const h = harness(t);
  h.attempt('crono-origem');
  const start = h.route('/sessions', 'POST', { mode: 'stopwatch' });
  h.move(16 * minute);
  const paused = h.change(start, 'pause');
  h.move(100 * minute);
  h.reinitialize();
  const reload = h.route('/sessions/' + start.id);
  assert.equal(reload.clock.phase, 'pause');
  assert.equal(reload.clock.focusMs, 16 * minute);
  assert.equal(reload.current, paused.current);
  const resumed = h.change(reload, 'resume');
  assert.equal(resumed.clock.remainingMs, null);
  h.move(22 * minute);
  const done = h.change(resumed, 'finish');
  assert.equal(done.clock.focusMs, 38 * minute);
  assert.equal(done.clock.transitions.length, 4);
});

test('cadastro transfere caderno e sessões vinculadas a tentativas recuperadas', t => {
  const h = harness(t);
  const guest = 'guest';
  h.attempt('visitante', undefined, guest);
  const old = h.route('/items?subject=Biologia', 'GET', undefined, guest).entries[0];
  const session = h.route('/sessions', 'POST', { mode: 'timer', minutes: 20 }, guest);
  h.db.prepare('UPDATE attempts SET owner=? WHERE id=?').run(owner, 'visitante');
  assert.equal(h.route('/items?subject=Biologia').entries[0].id, old.id);
  assert.equal(h.route('/sessions/' + session.id).id, session.id);
  assert.equal(h.route('', 'GET', undefined, guest).subjects.length, 0);
});

test('retificação substitui as ocorrências da tentativa sem duplicar a questão', t => {
  const h = harness(t);
  h.attempt('original', { 1: 'B', 4: 'B' });
  h.move(minute);
  h.attempt('outro', { 1: 'A', 4: 'B' });
  const first = h.route('/items?subject=Biologia').entries[0];
  assert.equal(first.trail[0].origin, 'original');
  h.route('/items/' + first.id, 'PATCH', { note: 'Questão para reler.' });
  const corrected = questions.map(question => question.id === '1' ? { ...question, key: 'B' } : question);
  h.db.prepare('UPDATE exams SET meta=?, questions=? WHERE id=?')
    .run(JSON.stringify({ ...meta, keyVersion: 'retificado' }), JSON.stringify(corrected), 'enem');
  const [item] = h.route('/items?subject=Biologia').entries;
  assert.equal(item.id, first.id);
  assert.equal(item.wrongs, 1);
  assert.equal(item.note, 'Questão para reler.');
  assert.deepEqual(item.trail.map(event => event.origin), ['outro']);
});
