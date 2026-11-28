import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server.js';
import { expectedQuestions, report } from '../exam.js';
import { clockState } from '../public/clock.js';
import { fixtures, fixtureForm } from './fixtures.js';

const examPlan = expectedQuestions({ institution: 'Inep', day: 1 });

test('quadro da sala avança em 30 minutos e pula marcos antigos', () => {
  const deadline = 330 * 60_000;
  assert.equal(clockState(0, deadline, 29 * 60_000).message, '');
  assert.equal(clockState(0, deadline, 30 * 60_000).message, 'Restam 5 horas');
  assert.equal(clockState(0, deadline, 128 * 60_000).message, 'Restam 3 horas e 30 minutos');
  assert.equal(clockState(0, deadline, deadline + 1).display, '00:00:00');
});

test('importação de PDF, versão, isolamento, persistência, entrega e prazo', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prova-e2e-'));
  const started = 1_700_000_000_000;
  let now = started;
  let app, base;
  async function startServer() {
    app = await createApp({ directory, clock: () => now, catalogDirectory: null });
    await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + app.address().port;
  }
  async function stopServer() { await new Promise(resolve => app.close(resolve)); }
  try {
    await startServer();
    const homepage = await fetch(base);
    assert.equal(homepage.status, 200);
    const html = await homepage.text();
    assert.match(html, /Notch/);
    const index = await fetch(base + '/index.html');
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /^text\/html/);
    assert.equal(await index.text(), html);
    const cookie = homepage.headers.get('set-cookie').split(';')[0];
    async function req(path, method = 'GET', data, status = 200) {
      const headers = { cookie };
      let body = data;
      if (data && !(data instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(data);
      }
      const response = await fetch(base + '/api/' + path, { method, headers, body });
      const payload = await response.json();
      assert.equal(response.status, status, JSON.stringify(payload));
      return payload;
    }
    assert.equal((await req('catalog')).exams.length, 0);
    await req('import', 'POST', fixtureForm(fixtures(examPlan, 2)), 400);
    const docs = fixtures(examPlan);
    const draft = await req('import', 'POST', fixtureForm(docs));
    assert.equal(draft.status, 'draft');
    assert.equal((await req('import', 'POST', fixtureForm(docs))).id, draft.id);
    const endpoint = 'exams/' + draft.id + '/';
    const review = await req(endpoint + 'review');
    assert.equal(review.rows.length, 95);
    assert.equal(review.rows[1].key, 'B');
    assert.equal(review.rows[1].page, 4);
    await req(endpoint + 'review', 'POST', { rows: review.rows, essayPage: 2, confirmed: false }, 400);
    review.rows[3].support = 2;
    await req(endpoint + 'review', 'POST', { rows: review.rows, essayPage: 2, confirmed: true });
    await req(endpoint + 'start', 'POST', {}, 400);
    await req(endpoint + 'key', 'GET', undefined, 404);
    const attempt = await req(endpoint + 'start', 'POST', { language: 'es' });
    assert.equal(attempt.questions.length, 90);
    assert.equal(attempt.questions[0].id, '1-es');
    assert.equal(attempt.questions[0].options.B, 'Texto da alternativa B');
    assert.match(attempt.questions[0].text, /Lee el texto/);
    assert.equal(attempt.questions[1].support, 2);
    assert.ok(attempt.questions[0].crop.ratio > 0);
    assert.ok(attempt.questions.every(question => !Object.hasOwn(question, 'key')));
    assert.equal(attempt.result, null);
    const image = await fetch(base + '/api/' + endpoint + 'page/4', { headers: { cookie } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await image.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
    const foreign = await fetch(base + '/api/attempts/' + attempt.id);
    assert.equal(foreign.status, 404);
    const path = 'attempts/' + attempt.id;
    const state = { answers: { '1-es': 'B', '46': 'D' }, marked: ['2-es'], essay: 'Minha redação preservada.', current: 'essay', revision: 0 };
    const saved = await req(path, 'PATCH', state);
    assert.equal(saved.revision, 1);
    await req(path, 'PATCH', state, 409);
    await stopServer();
    now += 120 * 60_000;
    await startServer();
    const resumed = await req(path);
    assert.equal(resumed.deadline, started + 330 * 60_000);
    assert.equal(resumed.now, now);
    assert.deepEqual(resumed.answers, state.answers);
    assert.deepEqual(resumed.marked, state.marked);
    assert.equal(resumed.essay, state.essay);
    assert.equal(resumed.current, 'essay');
    const delivered = await req(path + '/finish', 'POST', { ...state, revision: 1 });
    assert.equal(delivered.result.overall.correct, 1);
    assert.equal(delivered.result.overall.wrong, 1);
    assert.equal(delivered.result.overall.blank, 88);
    assert.equal(delivered.result.review[0].key, 'B');
    const blank = await req(endpoint + 'start', 'POST', { language: 'en' });
    now = blank.deadline;
    const expired = await req('attempts/' + blank.id, 'PATCH', { ...state, answers: { '1-en': 'A' } });
    assert.equal(expired.finished, blank.deadline);
    assert.equal(expired.result.overall.blank, 90);
    assert.equal((await req('catalog')).attempts.filter(item => item.finished !== null).length, 2);
  } finally {
    if (app?.listening) await stopServer();
    await rm(directory, { recursive: true, force: true });
  }
});

test('80 de 90, totais por área e dificuldade, e anulação fora do denominador', () => {
  const objective = examPlan.filter(row => row.language !== 'es').map(row => ({ ...row, key: 'A', difficulty: 'Sem classificação' }));
  const answers = Object.fromEntries(objective.map(row => [row.id, (row.number <= 38 || row.number >= 46 && row.number <= 87) ? 'A' : 'B']));
  const result = report(objective, answers);
  assert.deepEqual(result.overall, { total: 90, correct: 80, wrong: 10, blank: 0, invalid: 0 });
  assert.equal(result.areas.Linguagens.correct, 38);
  assert.equal(result.areas['Ciências Humanas'].correct, 42);
  assert.deepEqual(result.difficulty['Sem classificação'], result.overall);
  objective[0].key = 'X';
  assert.deepEqual(report(objective, answers).overall, { total: 89, correct: 79, wrong: 10, blank: 0, invalid: 1 });
});

test('catálogo oficial compartilhado permite simular imediatamente e protege as tentativas', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prova-oficial-'));
  let app;
  try {
    app = await createApp({ directory });
    await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + app.address().port;
    const catalogResponse = await fetch(base + '/api/catalog');
    const cookie = catalogResponse.headers.get('set-cookie').split(';')[0];
    const catalog = await catalogResponse.json();
    assert.equal(catalog.attempts.length, 0);
    for (const year of [2022, 2023, 2024]) {
      const days = catalog.exams.filter(exam => exam.meta.institution === 'Inep' && exam.meta.year === year).map(exam => exam.meta.day).sort();
      assert.deepEqual(days, [1, 2]);
    }
    assert.ok(catalog.exams.every(exam => exam.official && exam.status === 'published' && exam.documentAvailable));
    const first = catalog.exams.find(item => item.meta.institution === 'Inep' && item.meta.year === 2024 && item.meta.day === 1);
    const second = catalog.exams.find(item => item.meta.institution === 'Inep' && item.meta.year === 2024 && item.meta.day === 2);
    const start = (exam, language) => fetch(base + '/api/exams/' + exam.id + '/start', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ language })
    });

    assert.equal((await start(first, '')).status, 400);
    const firstAttempt = await (await start(first, 'es')).json();
    assert.equal(firstAttempt.questions.length, 90);
    assert.equal(firstAttempt.questions[0].id, '1-es');
    assert.ok(firstAttempt.exam.essayPage > 0);
    assert.ok(firstAttempt.questions.every(question => !Object.hasOwn(question, 'key')));
    const page = await fetch(base + '/api/exams/' + first.id + '/page/' + firstAttempt.questions[0].page);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'image/webp');
    const booklet = await fetch(base + '/api/exams/' + first.id + '/booklet');
    assert.equal(booklet.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await booklet.arrayBuffer()).toString('ascii', 0, 5), '%PDF-');
    assert.equal((await fetch(base + '/api/exams/' + first.id + '/key')).status, 404);
    assert.equal((await fetch(base + '/api/attempts/' + firstAttempt.id)).status, 404);

    const otherCatalog = await (await fetch(base + '/api/catalog')).json();
    assert.deepEqual(otherCatalog.exams.map(exam => exam.id), catalog.exams.map(exam => exam.id));
    assert.equal(otherCatalog.attempts.length, 0);

    const secondAttempt = await (await start(second, '')).json();
    assert.equal(secondAttempt.questions[0].number, 91);
    assert.equal(secondAttempt.questions.at(-1).number, 180);
    const result = await fetch(base + '/api/attempts/' + secondAttempt.id + '/finish', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: { '91': 'B' }, marked: [], essay: '', current: '91', revision: 0 })
    });
    assert.equal(result.status, 200);
    const delivered = await result.json();
    assert.deepEqual(delivered.result.overall, { total: 89, correct: 1, wrong: 0, blank: 88, invalid: 1 });
    assert.equal(delivered.result.review.find(question => question.number === 129).result, 'invalid');
  } finally {
    if (app?.listening) await new Promise(resolve => app.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
