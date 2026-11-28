import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../server.js';
import { isHighlight } from '../attempts.js';
import { report } from '../exam.js';
import { clockState } from '../public/clock.js';
import { reconcileDraft } from '../public/exam-session.js';

test('destaque usa fração exata, exclui anuladas e não inventa nota discursiva', () => {
  assert.equal(isHighlight({ total: 90, correct: 64 }), true);
  assert.equal(isHighlight({ total: 90, correct: 63 }), false);
  assert.equal(isHighlight({ total: 90, correct: 62 }), false);
  assert.equal(isHighlight({ total: 0, correct: 0 }), false);
  const rows = Array.from({ length: 91 }, (_, id) => ({ id: String(id), area: 'Matemática', key: id === 90 ? 'X' : 'A' }));
  rows.push({ id: 'open', type: 'discursive', area: 'Matemática', key: null });
  const answers = Object.fromEntries(rows.slice(0, 64).map(({ id }) => [id, 'A']));
  const result = report(rows, answers, { open: 'Demonstração' });
  assert.equal(result.overall.total, 90);
  assert.equal(result.overall.invalid, 1);
  assert.equal(result.overall.correct, 64);
  assert.equal(result.discursive[0].answer, 'Demonstração');
  assert.equal(isHighlight(result.overall), true);
  assert.deepEqual(clockState(0, 65 * 60_000, 30 * 60_000).marks.map(mark => [mark.minutes, mark.cleared]),
    [[30, true], [30, false], [5, false]]);
});

test('rascunho local incorpora alterações independentes e sinaliza conflito na mesma resposta', () => {
  const base = { answers: { 1: 'A' }, openAnswers: {}, marked: ['1'], essay: '', current: '1', revision: 2 };
  const state = { ...base, answers: { 1: 'B' }, marked: [], current: '2' };
  const saved = { ...base, answers: { 1: 'A', 2: 'C' }, essay: 'Texto confirmado', revision: 3 };
  assert.deepEqual(reconcileDraft({ base, state }, saved), {
    conflict: false, changed: true,
    state: { ...saved, answers: { 1: 'B', 2: 'C' }, marked: [], current: '2' }
  });
  assert.equal(reconcileDraft({ base, state }, { ...saved, answers: { 1: 'D' } }).conflict, true);
});

test('entrega concorrente e prazo sem navegador persistem um resultado e bloqueiam mudanças', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notch-prazo-'));
  let server, reader;
  let now = 1_700_000_000_000;
  try {
    server = await createApp({ directory, clock: () => now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const response = await fetch(base + '/api/catalog');
    const cookie = response.headers.getSetCookie()[0].split(';')[0];
    const catalog = await response.json();
    const headers = { cookie, 'Content-Type': 'application/json' };
    const api = async (path, method = 'GET', data) => {
      const result = await fetch(base + '/api/' + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
      return { status: result.status, body: await result.json() };
    };
    for (const [bank, duration] of [['Inep', 300], ['FUVEST', 300], ['Comvest', 300], ['Vunesp', 300]]) {
      const exam = catalog.exams.find(item => item.meta.institution === bank && item.meta.year === 2024 && item.meta.format === 'objective');
      assert.ok(exam, bank);
      const { body: attempt } = await api('exams/' + exam.id + '/start', 'POST', { mode: 'timed' });
      assert.equal(attempt.deadline - attempt.started, duration * 60_000);
      assert.equal(attempt.result, null);
      assert.ok(!attempt.exam.meta.keySource && !attempt.exam.meta.keyMirror);
      assert.ok(attempt.questions.every(row => !Object.hasOwn(row, 'key')));
      const file = await fetch(base + '/api/exams/' + exam.id + '/page/' + attempt.questions[0].page, { headers });
      assert.equal(file.headers.get('content-type'), 'image/webp');
      assert.equal((await api('attempts/' + attempt.id + '/key')).status, 404);
    }

    const { body: start } = await api('exams/enem-2024-dia-2/start', 'POST', { mode: 'timed' });
    const { body: again } = await api('exams/enem-2024-dia-2/start', 'POST', { mode: 'timed' });
    assert.equal(again.id, start.id);
    const path = 'attempts/' + start.id;
    const answer = { answers: { 91: 'B' }, openAnswers: {}, marked: [], essay: '', current: '91', revision: 0 };
    now += 30 * 60_000;
    const [first, retry] = await Promise.all([
      api(path + '/finish', 'POST', answer), api(path + '/finish', 'POST', answer)
    ]);
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(first.body.finished, retry.body.finished);
    assert.equal(first.body.result.overall.correct, 1);
    assert.equal(first.body.elapsed, 30 * 60_000);

    const { body: expires } = await api('exams/enem-2024-dia-2/start', 'POST', { mode: 'timed' });
    const expiresPath = 'attempts/' + expires.id;
    assert.equal((await api(expiresPath, 'PATCH', answer)).status, 200);
    now = expires.deadline + 60_000;
    await wait(1150);
    reader = new DatabaseSync(join(directory, 'provas.sqlite'), { readOnly: true });
    assert.equal(reader.prepare('SELECT finished FROM attempts WHERE id=?').get(expires.id).finished, expires.deadline);
    assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM attempt_grades WHERE attempt_id=?').get(expires.id).n, 1);
    const overdue = await api(expiresPath + '/finish', 'POST', { ...answer, answers: { 91: 'C' }, revision: 1 });
    assert.equal(overdue.body.expired, true);
    assert.equal(overdue.body.result.overall.correct, 1);
    reader.close();
    reader = null;

    const { body: writing } = await api('exams/unicamp-2024-fase-2-dia-2-exatas/start', 'POST', { mode: 'free' });
    const question = writing.questions[0].id;
    const draft = { answers: {}, openAnswers: { [question]: 'Redigi meu raciocínio.' }, marked: [], essay: '', current: question, revision: 0 };
    const writingPath = 'attempts/' + writing.id;
    assert.equal((await api(writingPath, 'PATCH', draft)).status, 200);
    const final = await api(writingPath + '/finish', 'POST', { ...draft, revision: 1 });
    assert.equal(final.body.result.overall.total, 0);
    assert.equal(final.body.result.highlight, false);
    assert.equal(final.body.result.discursive[0].answer, 'Redigi meu raciocínio.');
    const assessed = await api(writingPath + '/self-assessment', 'POST', { question, rating: 'partial' });
    assert.equal(assessed.body.result.discursive[0].selfAssessment, 'partial');
  } finally {
    reader?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
