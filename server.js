import { createMailer } from './mail.js';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, mkdtemp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { institutions, extractPdf, extractLayout, questionLayout, suggestQuestions, validateReview } from './exam.js';
import { keyVersion, officialOwner, seedCatalog } from './catalog.js';
import { createAuth, publicUser } from './auth.js';
import { createAttempts, migrateAttempts } from './attempts.js';
import { createProfileRanking } from './profile-ranking.js';
import { createRevision } from './revision.js';
import { createAttemptInsights, createPilot } from './attempt-insights.js';
import { createAgenda } from './agenda.js';
import { createSocial } from './social.js';
import { createCommunity } from './community.js';
import { createQuestionBank, editorialFor } from './question-bank.js';

const run = promisify(execFile);
const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const indexFile = fileURLToPath(new URL('./index.html', import.meta.url));
const bundledCatalog = fileURLToPath(new URL('./catalog/', import.meta.url));
const staticTypes = {
  '/app.js': 'text/javascript; charset=utf-8',
  '/clock.js': 'text/javascript; charset=utf-8',
  '/style.css': 'text/css; charset=utf-8',
  '/mascote.webp': 'image/webp',
  '/mascote-revisao.webp': 'image/webp',
  '/mascote-entrega.webp': 'image/webp',
  '/astronauta.webp': 'image/webp',
  '/foguete.webp': 'image/webp',
  '/space-theme.js': 'text/javascript; charset=utf-8',
  '/space-theme.css': 'text/css; charset=utf-8',
  '/space-guide.js': 'text/javascript; charset=utf-8',
  '/space-guide.css': 'text/css; charset=utf-8',
  '/attempt-events.js': 'text/javascript; charset=utf-8',
  '/attempt-studio.js': 'text/javascript; charset=utf-8',
  '/attempt-studio.css': 'text/css; charset=utf-8',
  '/agenda.js': 'text/javascript; charset=utf-8',
  '/agenda.css': 'text/css; charset=utf-8',
  '/agenda-sw.js': 'text/javascript; charset=utf-8',
  '/community.js': 'text/javascript; charset=utf-8',
  '/community.css': 'text/css; charset=utf-8',
  '/social.js': 'text/javascript; charset=utf-8',
  '/question-bank.js': 'text/javascript; charset=utf-8',
  '/question-bank.css': 'text/css; charset=utf-8',
  '/study.js': 'text/javascript; charset=utf-8',
  '/revision.js': 'text/javascript; charset=utf-8',
  '/exam-session.js': 'text/javascript; charset=utf-8',
  '/study.css': 'text/css; charset=utf-8',
  '/review.css': 'text/css; charset=utf-8',
  '/exam-session.css': 'text/css; charset=utf-8',
  '/fonts/bricolage-grotesque.woff2': 'font/woff2',
  '/fonts/source-sans-3.woff2': 'font/woff2'
};
const encode = JSON.stringify;
const decode = JSON.parse;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function publicExam(exam, includeKey = false) {
  const { keySource, keyMirror, ...meta } = exam.meta;
  if (includeKey || exam.status === 'draft') Object.assign(meta, { keySource, keyMirror });
  return {
    id: exam.id, meta, status: exam.status, pageCount: exam.page_count,
    essayPage: exam.essay_page, documentAvailable: !!exam.has_booklet, official: exam.owner === officialOwner
  };
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function body(req, limit = 100_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'O arquivo excede o limite de importação.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function json(req, limit) {
  try { return decode(await body(req, limit)); }
  catch (error) {
    if (error.status) throw error;
    fail(400, 'Dados inválidos.');
  }
}

function metadata(form) {
  const institution = form.get('institution');
  const official = Object.hasOwn(institutions, institution) && institutions[institution];
  const year = Number(form.get('year'));
  const day = Number(form.get('day'));
  const duration = Number(form.get('duration'));
  const count = institution === 'Inep' ? 90 : Number(form.get('count'));
  const edition = String(form.get('edition') ?? '').trim();
  const phase = String(form.get('phase') ?? '').trim();
  const version = String(form.get('version') ?? '').trim();
  const bookletSource = String(form.get('bookletSource') ?? '').trim();
  const keySource = String(form.get('keySource') ?? '').trim();
  const officialHost = {
    Inep: /(^|\.)(inep\.gov\.br|gov\.br)$/,
    FUVEST: /(^|\.)fuvest\.br$/,
    Comvest: /(^|\.)unicamp\.br$/,
    Vunesp: /(^|\.)vunesp\.com\.br$/
  };
  function validSource(source) {
    try {
      const url = new URL(source);
      return url.protocol === 'https:' && !url.username && !url.password &&
        source.length <= 600 && officialHost[institution]?.test(url.hostname);
    } catch { return false; }
  }
  if (!official || !Number.isInteger(year) || year < 1998 || year > 2100 ||
      ![1, 2].includes(day) || !Number.isInteger(duration) || duration < 30 || duration > 720 ||
      !Number.isInteger(count) || count < 1 || count > 200 ||
      [edition, phase, version].some(value => !value || value.length > 60) ||
      !validSource(bookletSource) || !validSource(keySource)) {
    fail(400, 'Confira instituição, duração, identificação do caderno e links HTTPS oficiais.');
  }
  return {
    institution, exam: official.exam, year, day, duration, count, edition, phase, version,
    bookletSource, keySource, consulted: new Date().toISOString().slice(0, 10),
    essay: institution === 'Inep' ? day === 1 : form.has('essay'),
    alternatives: institution === 'Comvest' ? 'ABCD' : 'ABCDE',
    scoring: institution === 'Inep' ? 'Acertos entre questões válidas. Questões anuladas ficam fora do denominador.' :
      'Acertos brutos entre questões válidas. A pontuação oficial da instituição requer conferência.'
  };
}

function checkPrintedVersion(meta, booklet, key) {
  if (meta.institution !== 'Inep') return;
  const color = /\b(AZUL|AMAREL[AO]|BRANC[AO]|ROS[AO]|CINZA|VERDE|LARANJA|ROX[AO])\b/i;
  const identity = document => {
    const lines = document.split('\n').filter(line => /\bCADERNO\b/i.test(line));
    return {
      number: lines.map(line => line.match(/\bCADERNO\s*(?:N[º°.]\s*)?(\d+)\b/i)?.[1]).find(Boolean),
      color: lines.map(line => line.match(color)?.[1].toUpperCase()).find(Boolean)
    };
  };
  const expected = identity('CADERNO ' + meta.version.replace(/^caderno\s+/i, ''));
  const printed = [booklet, key].map(document => identity(document.slice(0, 2).join('\n')));
  for (const field of ['number', 'color']) {
    const identifiers = [expected, ...printed].map(item => item[field]).filter(Boolean)
      .map(value => field === 'number' ? Number(value) : value.replace(/^(AMAREL|BRANC|ROS|ROX)[AO]$/, '$1'));
    if (new Set(identifiers).size > 1) fail(400, 'A identificação impressa nos PDFs diverge da versão informada.');
  }
}

export async function createApp({ directory = resolve('data'), clock = Date.now, catalogDirectory = bundledCatalog, mailer = createMailer(), push } = {}) {
  await mkdir(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'provas.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS exams (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, identity TEXT NOT NULL, meta TEXT NOT NULL,
      status TEXT NOT NULL, booklet BLOB NOT NULL, answer_key BLOB NOT NULL, booklet_hash TEXT NOT NULL,
      key_hash TEXT NOT NULL, page_count INTEGER NOT NULL, essay_page INTEGER, questions TEXT NOT NULL,
      UNIQUE(owner, identity)
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, exam_id TEXT NOT NULL, language TEXT NOT NULL,
      started INTEGER NOT NULL, deadline INTEGER NOT NULL, finished INTEGER,
      answers TEXT NOT NULL DEFAULT '{}', marked TEXT NOT NULL DEFAULT '[]',
      essay TEXT NOT NULL DEFAULT '', current TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS attempts_owner ON attempts(owner, started);
  `);
  if (catalogDirectory) {
    try { await seedCatalog(db, catalogDirectory); }
    catch (error) { db.close(); throw error; }
  }
  migrateAttempts(db);
  const agenda = createAgenda(db, { clock, push });
  const pilot = createPilot(db, clock);
  let questionBank, community;
  const auth = createAuth(db, clock, { mailer, onClaimGuest(guest, owner) {
    agenda.migrateGuest(guest, owner);
    questionBank.transferGuest(owner, guest);
  } });
  const profiles = createProfileRanking(db, { clock, listAwards: agenda.listAwards });
  const social = createSocial(db, { profiles, clock, notify: agenda.notify });
  const mayReveal = roomId => Boolean(community?.mayReveal(roomId));
  const revision = createRevision(db, {
    clock, agenda, pilot, canRecordAttempt: attempt => !attempt.room_id || mayReveal(attempt.room_id),
    findEquivalent: (owner, ref) => questionBank.findEquivalent(owner, ref)
  });
  const getExam = (id, owner) => {
    const exam = db.prepare(`SELECT id,owner,meta,status,page_count,essay_page,questions,key_hash,length(booklet) AS has_booklet
      FROM exams WHERE id=? AND owner IN (?,?)`).get(id, owner, officialOwner);
    if (!exam) fail(404, 'Prova indisponível.');
    exam.meta = decode(exam.meta);
    exam.meta.format ??= exam.meta.essay ? 'mixed' : 'objective';
    const questions = decode(exam.questions);
    exam.meta.keyVersion = keyVersion(questions, exam.key_hash);
    if (exam.owner === officialOwner) {
      exam.questions = encode(questions.map(question => {
        const classification = editorialFor(exam.id, question.id);
        if (!classification) return question;
        const { subject, topic, difficulty } = classification;
        return { ...question, subject, topic, difficulty };
      }));
    }
    return exam;
  };
  const attempts = createAttempts(db, { clock, getExam, publicExam, profiles, revision, agenda, pilot, mayReveal, completeRoomCommitment: (id, owner) => community?.completeCommitment(id, owner) });
  const insights = createAttemptInsights(db, { clock, getAttempt: attempts.load, mayReveal, pilot,
    findEquivalent: (owner, reference) => questionBank.findEquivalent(owner, reference), launchShort: attempts.startShort });
  questionBank = createQuestionBank(db, { clock, launchShort: attempts.startShort, mayReveal });
  community = createCommunity(db, { clock, getExam, publicExam, attempts, social, agenda,
    shareableAnnotation: insights.shareableAnnotation });
  attempts.backfill();
  async function importExam(req, owner) {
    if (!req.headers['content-type']?.startsWith('multipart/form-data;')) fail(400, 'Envie o formulário com os dois PDFs.');
    let form;
    try {
      form = await new Response(await body(req, 55 * 1024 * 1024),
        { headers: { 'content-type': req.headers['content-type'] } }).formData();
    } catch (error) {
      if (error.status) throw error;
      fail(400, 'Não foi possível ler os arquivos enviados.');
    }
    const meta = metadata(form);
    const bookletFile = form.get('booklet');
    const keyFile = form.get('key');
    if (!(bookletFile instanceof File) || !(keyFile instanceof File) ||
        bookletFile.size > 50 * 1024 * 1024 || keyFile.size > 5 * 1024 * 1024) {
      fail(400, 'Envie o caderno (até 50 MB) e o gabarito (até 5 MB) em PDF.');
    }
    const booklet = Buffer.from(await bookletFile.arrayBuffer());
    const key = Buffer.from(await keyFile.arrayBuffer());
    if ([booklet, key].some(bytes => bytes.subarray(0, 5).toString() !== '%PDF-')) fail(400, 'Os dois arquivos devem ser PDFs.');
    const identity = encode([meta.institution, meta.year, meta.edition.toLowerCase(), meta.phase.toLowerCase(), meta.day, meta.version.toLowerCase()]);
    const bookletHash = hash(booklet);
    const keyHash = hash(key);
    if (bookletHash === keyHash) fail(400, 'Envie arquivos diferentes para caderno e gabarito.');
    const known = db.prepare('SELECT id,identity,booklet_hash,key_hash FROM exams WHERE owner=? AND (identity=? OR booklet_hash=? OR key_hash=?)')
      .all(owner, identity, bookletHash, keyHash);
    const same = known.find(row => row.identity === identity && row.booklet_hash === bookletHash && row.key_hash === keyHash);
    if (same) return publicExam(getExam(same.id, owner));
    if (known.length) fail(409, 'Já existe uma importação com essa identificação ou com um dos PDFs. Confira a edição e a versão.');
    const temporary = await mkdtemp(join(tmpdir(), 'prova-import-'));
    try {
      const bookletPath = join(temporary, 'caderno.pdf');
      const keyPath = join(temporary, 'gabarito.pdf');
      await Promise.all([writeFile(bookletPath, booklet), writeFile(keyPath, key)]);
      let pages, keyPages;
      try { [pages, keyPages] = await Promise.all([extractPdf(bookletPath), extractPdf(keyPath)]); }
      catch { fail(422, 'Não foi possível abrir os PDFs. Confira se estão íntegros e sem senha.'); }
      if (pages.length > 200) fail(422, 'O caderno excede 200 páginas. Envie apenas a versão escolhida.');
      checkPrintedVersion(meta, pages, keyPages);
      const suggestion = suggestQuestions(meta, pages, keyPages);
      const id = randomUUID();
      auth.assertCurrentGuest(owner);
      db.prepare(`INSERT INTO exams VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, identity) DO NOTHING`).run(id, owner, identity, encode(meta), booklet, key,
          bookletHash, keyHash, pages.length, suggestion.essayPage || null, encode(suggestion.rows));
      const saved = db.prepare('SELECT id,booklet_hash,key_hash FROM exams WHERE owner=? AND identity=?').get(owner, identity);
      if (saved.booklet_hash !== bookletHash || saved.key_hash !== keyHash) fail(409, 'Outra importação usou essa identificação.');
      return publicExam(getExam(saved.id, owner));
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  async function routes(req, res, identity, url) {
    const { pathname: path, searchParams } = url;
    const send = value => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(encode(value)); };
    const method = req.method;
    const { owner, account } = identity;
    if (method === 'GET' && path === '/api/auth/email') return send(auth.emailStatus(identity));
    const emailRoute = path.match(/^\/api\/auth\/email\/(verify|reset)\/(request|complete)$/);
    if (method === 'POST' && emailRoute) {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'Envie os dados como JSON.');
      const [, purpose, action] = emailRoute;
      const input = await json(req);
      return send(await (action === 'request' ? auth.sendEmailLink(req, identity, input, purpose)
        : auth.consumeEmailLink(req, res, identity, input, purpose)));
    }
    if (method === 'GET' && path === '/api/auth/recovery') return send(auth.recoveryStatus(identity));
    if (method === 'POST' && path === '/api/auth/recovery/code') return send(await auth.recoveryCode(req, identity, await json(req)));
    if (method === 'POST' && path === '/api/auth/recovery/reset') {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'Envie os dados como JSON.');
      return send(await auth.resetPassword(req, res, identity, await json(req)));
    }
    if (method === 'GET' && path === '/api/auth/session') return send({ user: publicUser(account) });
    if (method === 'POST' && path === '/api/auth/logout') return send(auth.logOut(req, res, identity));
    if (method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(path)) {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'Envie os dados como JSON.');
      return send(await auth.signIn(req, res, identity, await json(req), path === '/api/auth/register'));
    }
    if (method === 'GET' && path === '/api/catalog') {
      const exams = db.prepare(`SELECT id,owner,meta,status,page_count,essay_page,length(booklet) AS has_booklet
        FROM exams WHERE owner IN (?,?) ORDER BY rowid DESC`).all(owner, officialOwner)
        .map(exam => {
          const meta = decode(exam.meta);
          return publicExam({ ...exam, meta: { ...meta, format: meta.format ?? (meta.essay ? 'mixed' : 'objective') } });
        }).filter(exam => exam.meta.studyKind !== 'short');
      return send({ exams, attempts: attempts.list(owner), institutions, user: publicUser(account) });
    }
    const readJson = async (limit) => {
      const value = await json(req, limit);
      auth.assertCurrentGuest(owner);
      return value;
    };
    if (/^\/api\/(agenda|notifications)(?:\/|$)/.test(path)) {
      await agenda.sweep();
      if (await agenda.handle({ method, path, searchParams, owner, account, readJson, send })) return;
    }
    if (path === '/api/friends' || path.startsWith('/api/friends/')) {
      return send(social.route({ method, path, account, owner, authorization: req.headers.authorization,
        input: method === 'POST' ? await readJson() : undefined }));
    }
    if (path === '/api/community' || path.startsWith('/api/community/')) {
      return send(await community.route({ method, path, owner, account, searchParams,
        body: method === 'GET' ? undefined : await readJson() }));
    }
    if (path === '/api/question-bank' || path.startsWith('/api/question-bank/')) {
      return send(await questionBank.route({ method, path, owner, searchParams,
        input: method === 'POST' ? await readJson() : undefined }));
    }
    if (method === 'GET' && path === '/api/pilot') return send({ events: pilot.aggregate(req.headers.authorization) });
    const instrument = path.match(/^\/api\/attempts\/([\w-]+)\/(annotations|events|insights|practice|replay-open|report-item|reflection|restart)(?:\/([\w-]+))?$/);
    if (instrument) {
      const [, id, action, questionId] = instrument;
      if (method === 'POST' && action === 'restart' && !questionId) return send(attempts.restart(id, owner));
      const allowed = action === 'annotations' ? questionId && ['GET','PATCH'].includes(method)
        : !questionId && method === (action === 'insights' ? 'GET' : 'POST');
      if (!allowed) fail(404, 'Rota de tentativa indisponível.');
      return send(insights.access({ id, action, questionId, method, owner,
        input: method === 'GET' ? undefined : await readJson(1024 * 1024) }));
    }
    if (path === '/api/revision' || path.startsWith('/api/revision/')) {
      const input = method === 'GET' ? undefined : await json(req);
      if (method !== 'GET') auth.assertCurrentGuest(owner);
      return send(await revision.route({ method, path, owner, input, searchParams }));
    }
    if (path.startsWith('/api/profile') || path.startsWith('/api/ranking')) {
      attempts.sweep();
      if (await profiles.handle({ method, path, searchParams, owner, account, authorization: req.headers.authorization, contentType: req.headers['content-type'],
        readJson, readBody: limit => body(req, limit), send,
        sendMedia(bytes, mime) { res.setHeader('Content-Type', mime); res.end(bytes); } })) return;
    }
    if (method === 'POST' && path === '/api/import') return send(await importExam(req, owner));
    const examMatch = path.match(/^\/api\/exams\/([\w-]+)\/(review|start|booklet|key|page\/\d+)$/);
    if (examMatch) {
      const exam = getExam(examMatch[1], owner);
      const action = examMatch[2];
      if (method === 'GET' && action === 'review' && exam.status === 'draft') {
        return send({ exam: publicExam(exam), rows: decode(exam.questions) });
      }
      if (method === 'POST' && action === 'review' && exam.status === 'draft') {
        let review;
        try { review = validateReview({ ...exam, pageCount: exam.page_count }, await json(req)); }
        catch (error) { if (error.status) throw error; fail(400, error.message); }
        const temporary = await mkdtemp(join(tmpdir(), 'prova-review-'));
        try {
          const file = join(temporary, 'caderno.pdf');
          await writeFile(file, db.prepare('SELECT booklet FROM exams WHERE id=?').get(exam.id).booklet);
          const layout = await extractLayout(file).catch(() => []);
          const byPage = Map.groupBy(review.rows, row => row.page);
          const regions = Object.assign({}, ...Array.from(byPage, ([page, rows]) =>
            questionLayout(layout[page - 1], rows, exam.meta.alternatives)));
          review.rows = review.rows.map(row => ({ ...row, ...regions[row.id] }));
        } finally { await rm(temporary, { recursive: true, force: true }); }
        auth.assertCurrentGuest(owner);
        db.prepare(`UPDATE exams SET status='published', questions=?, essay_page=? WHERE id=? AND status='draft'`)
          .run(encode(review.rows), review.essayPage, exam.id);
        return send(publicExam(getExam(exam.id, owner)));
      }
      if (method === 'GET' && ((action === 'booklet' && exam.has_booklet) || (action === 'key' && exam.status === 'draft'))) {
        const document = action === 'booklet'
          ? db.prepare('SELECT booklet AS bytes FROM exams WHERE id=?').get(exam.id)
          : db.prepare('SELECT answer_key AS bytes FROM exams WHERE id=?').get(exam.id);
        res.setHeader('Content-Type', 'application/pdf');
        return res.end(document.bytes);
      }
      if (method === 'GET' && action.startsWith('page/')) {
        const page = Number(action.slice(5));
        if (page < 1 || page > exam.page_count) fail(404, 'Página indisponível.');
        if (exam.owner === officialOwner && catalogDirectory) {
          try {
            const bytes = await readFile(join(catalogDirectory, 'pages', exam.id, page + '.webp'));
            res.setHeader('Content-Type', 'image/webp');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.end(bytes);
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        if (!exam.has_booklet) fail(404, 'Página indisponível.');
        const cache = join(directory, exam.id + '-' + page + '.png');
        let bytes;
        try { bytes = await readFile(cache); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          const temporary = await mkdtemp(join(directory, '.prova-page-'));
          try {
            const input = join(temporary, 'caderno.pdf');
            const output = join(temporary, 'page');
            await writeFile(input, db.prepare('SELECT booklet FROM exams WHERE id=?').get(exam.id).booklet);
            await run('pdftoppm', ['-f', String(page), '-l', String(page), '-scale-to', '1800',
              '-singlefile', '-png', input, output], { timeout: 15000 });
            bytes = await readFile(output + '.png');
            await rename(output + '.png', cache);
          } finally { await rm(temporary, { recursive: true, force: true }); }
        }
        res.setHeader('Content-Type', 'image/png');
        return res.end(bytes);
      }
      if (method === 'POST' && action === 'start' && exam.status === 'published') {
        const input = await json(req);
        auth.assertCurrentGuest(owner);
        return send(attempts.start(exam, owner, input));
      }
    }
    const attemptMatch = path.match(/^\/api\/attempts\/([\w-]+)(?:\/(finish|pause|resume|check|self-assessment|key))?$/);
    if (attemptMatch) {
      const [, id, action] = attemptMatch;
      if (method === 'GET' && !action) {
        const { attempt, exam } = attempts.load(id, owner);
        return send(attempts.view(attempt, exam));
      }
      if (method === 'GET' && action === 'key') {
        const { attempt, exam } = attempts.load(id, owner);
        if (!attempts.revealed(attempt)) fail(404, 'Gabarito indisponível antes da liberação.');
        const { answer_key } = db.prepare('SELECT answer_key FROM exams WHERE id=?').get(exam.id);
        if (!answer_key.length) fail(404, 'Gabarito indisponível.');
        res.setHeader('Content-Type', 'application/pdf');
        return res.end(answer_key);
      }
      if ((method === 'PATCH' && !action) || (method === 'POST' && action && action !== 'key')) {
        const input = await json(req, 4 * 1024 * 1024);
        auth.assertCurrentGuest(owner);
        return send(attempts.write(id, owner, action ?? 'save', input));
      }
    }
    if (method === 'GET' && ['/', '/index.html'].includes(path)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(await readFile(indexFile));
    }
    if (method === 'GET' && Object.hasOwn(staticTypes, path)) {
      res.setHeader('Content-Type', staticTypes[path]);
      return res.end(await readFile(join(publicDir, path.slice(1))));
    }
    fail(404, 'Página indisponível.');
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (!['GET', 'HEAD'].includes(req.method)) {
        const fetchSite = req.headers['sec-fetch-site'];
        const origin = req.headers.origin;
        if (fetchSite === 'same-site' || fetchSite === 'cross-site' ||
            (!fetchSite && origin && !['http://', 'https://'].some(protocol => origin === protocol + req.headers.host))) {
          fail(403, 'Origem inválida.');
        }
      }
      await routes(req, res, auth.requestIdentity(req, res), new URL(req.url, 'http://localhost'));
    } catch (error) {
      if (!error.status) console.error(error);
      res.statusCode = error.status || 500;
      if (error.retryAfter) res.setHeader('Retry-After', error.retryAfter);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(encode({ error: error.status ? error.message : 'Ocorreu um erro ao processar a solicitação.' }));
    }
  });
  const sweep = setInterval(() => {
    try {
      attempts.sweep();
      revision.sweep();
      community.sweep();
      Promise.resolve(agenda.sweep()).catch(error => console.error(error.message));
    } catch (error) { console.error(error); }
  }, 1000);
  sweep.unref();
  server.on('close', () => {
    clearInterval(sweep);
    db.close();
  });
  return server;
}
