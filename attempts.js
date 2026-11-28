import { createHash, randomUUID } from 'node:crypto';
import { isDiscursive, report } from './exam.js';

const encode = JSON.stringify;
const decode = JSON.parse;
const timed = 'timed';
const free = 'free';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function isHighlight({ correct, total }) {
  return total > 0 && 100 * correct > 70 * total;
}

export function elapsedTime(attempt, now) {
  const end = attempt.finished ?? attempt.paused_at ?? now;
  return Math.max(0, end - attempt.started - attempt.paused_ms);
}

export function attemptQuestions(exam, attempt) {
  return decode(exam.questions).filter(question => !question.language || question.language === attempt.language);
}

const selectors = ["mode TEXT NOT NULL DEFAULT 'timed'", 'paused_at INTEGER', 'paused_ms INTEGER NOT NULL DEFAULT 0',
  "open_answers TEXT NOT NULL DEFAULT '{}'", "self_review TEXT NOT NULL DEFAULT '{}'", 'key_version TEXT'];

export function migrateAttempts(db) {
  const existing = new Set(db.prepare('PRAGMA table_info(attempts)').all().map(column => column.name));
  for (const column of selectors) {
    if (!existing.has(column.split(' ')[0])) db.exec('ALTER TABLE attempts ADD COLUMN ' + column);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS attempts_deadline ON attempts(deadline) WHERE finished IS NULL AND mode='timed';
    CREATE INDEX IF NOT EXISTS attempts_active ON attempts(owner,exam_id,mode) WHERE finished IS NULL;
    CREATE TABLE IF NOT EXISTS attempt_grades (
      attempt_id TEXT PRIMARY KEY REFERENCES attempts(id),
      key_version TEXT NOT NULL,
      score TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attempt_grade_history (
      attempt_id TEXT NOT NULL REFERENCES attempts(id), key_version TEXT NOT NULL,
      scored_at INTEGER NOT NULL, score TEXT NOT NULL, PRIMARY KEY (attempt_id,key_version)
    );
  `);

}

export function createAttempts(db, { clock, getExam, publicExam, profiles, revision }) {
  const get = db.prepare('SELECT * FROM attempts WHERE id=? AND owner=?');
  const markFinished = db.prepare('UPDATE attempts SET finished=?, paused_at=NULL, key_version=? WHERE id=? AND finished IS NULL');
  const save = db.prepare(`UPDATE attempts SET answers=?, marked=?, essay=?, open_answers=?, current=?, revision=revision+1
    WHERE id=? AND finished IS NULL`);
  const getGrade = db.prepare('SELECT key_version FROM attempt_grades WHERE attempt_id=?');
  const saveGrade = db.prepare(`INSERT INTO attempt_grades VALUES(?,?,?)
    ON CONFLICT(attempt_id) DO UPDATE SET key_version=excluded.key_version,score=excluded.score`);
  const saveAudit = db.prepare('INSERT OR IGNORE INTO attempt_grade_history VALUES(?,?,?,?)');

  function resultFor(attempt, exam) {
    const result = report(attemptQuestions(exam, attempt), decode(attempt.answers),
      decode(attempt.open_answers), decode(attempt.self_review));
    const previous = db.prepare(`SELECT g.score FROM attempts a JOIN attempt_grades g ON a.id=g.attempt_id
      WHERE a.owner=? AND a.exam_id=? AND a.language=? AND a.mode=? AND a.id<>? AND a.finished<=?
      AND a.started<=? ORDER BY a.finished DESC, a.rowid DESC LIMIT 1`)
      .get(attempt.owner, exam.id, attempt.language, attempt.mode, attempt.id, attempt.finished, attempt.started);
    const { correct, total } = result.overall;
    const reference = previous ? decode(previous.score) : null;
    return { ...result, highlight: isHighlight(result.overall),
      evolution: total && reference?.total ? 100 * (correct / total - reference.correct / reference.total) : null };
  }

  function syncResult(attempt, exam) {
    const version = exam.meta.keyVersion;
    const previous = getGrade.get(attempt.id);
    if (previous?.key_version === version) return;
    const rows = attemptQuestions(exam, attempt);
    const result = report(rows, decode(attempt.answers), decode(attempt.open_answers), decode(attempt.self_review));
    const stats = encode(result.overall);
    db.prepare('UPDATE attempts SET key_version=? WHERE id=?').run(version, attempt.id);
    saveGrade.run(attempt.id, version, stats);
    saveAudit.run(attempt.id, version, clock(), stats);
    profiles?.recordResult({ ...attempt, key_version: version }, exam, result);
    revision?.recordAttempt(attempt, exam, rows);
  }

  function complete(attempt, exam, finished) {
    if (markFinished.run(finished, exam.meta.keyVersion, attempt.id).changes) {
      syncResult(get.get(attempt.id, attempt.owner), exam);
    }
    return get.get(attempt.id, attempt.owner);
  }

  function requireAttempt(id, owner) {
    const attempt = get.get(id, owner);
    if (!attempt) fail(404, 'Tentativa indisponível.');
    return attempt;
  }

  function settled(attempt, exam, now = clock()) {
    return attempt.finished === null && attempt.mode === timed && attempt.deadline <= now
      ? complete(attempt, exam, attempt.deadline) : attempt;
  }

  function load(id, owner) {
    const attempt = requireAttempt(id, owner);
    const exam = getExam(attempt.exam_id, owner);
    if (attempt.finished === null && attempt.mode === timed && attempt.deadline <= clock()) {
      return { attempt: transaction(db, () => settled(requireAttempt(id, owner), exam)), exam };
    }
    return { attempt, exam };
  }

  function summary(attempt, exam) {
    const rows = attemptQuestions(exam, attempt);
    const record = publicExam(exam, attempt.finished !== null);
    const repeated = !!db.prepare(`SELECT 1 AS prior FROM attempts
      WHERE owner=? AND exam_id=? AND started<=? AND rowid < (SELECT rowid FROM attempts WHERE id=?)
      AND finished IS NOT NULL LIMIT 1`).get(attempt.owner, exam.id, attempt.started, attempt.id);
    return {
      id: attempt.id, exam: record, mode: attempt.mode, started: attempt.started,
      deadline: attempt.mode === timed ? attempt.deadline : null,
      expired: attempt.finished === attempt.deadline && attempt.mode === timed,
      finished: attempt.finished, pausedAt: attempt.paused_at, elapsed: elapsedTime(attempt, clock()),
      current: attempt.current, questionNumber: rows.find(row => row.id === attempt.current)?.number ?? rows[0]?.number ?? null,
      answered: Object.keys(decode(attempt.answers)).length + Object.keys(decode(attempt.open_answers)).length,
      repeated
    };
  }

  function view(attempt, exam) {
    return {
      ...summary(attempt, exam), now: clock(), language: attempt.language, revision: attempt.revision,
      answers: decode(attempt.answers), openAnswers: decode(attempt.open_answers), marked: decode(attempt.marked),
      essay: attempt.essay, scope: createHash('sha256').update(attempt.owner).digest('hex').slice(0, 24),
      questions: attemptQuestions(exam, attempt).map(({ key, expectedAnswer, expectedSource, criteria, solution, ...question }) => question),
      result: attempt.finished === null ? null : resultFor(attempt, exam)
    };
  }

  function start(exam, owner, input) {
    const mode = input?.mode ?? timed;
    if (![timed, free].includes(mode)) fail(400, 'Escolha o modo de prova.');
    const needsLanguage = exam.meta.institution === 'Inep' && exam.meta.day === 1;
    const language = needsLanguage ? input?.language : '';
    if (needsLanguage && !['en', 'es'].includes(language)) fail(400, 'Escolha inglês ou espanhol.');
    const attempt = transaction(db, () => {
      const started = clock();
      const previous = db.prepare(`SELECT * FROM attempts WHERE owner=? AND exam_id=? AND mode=?
        AND language=? AND finished IS NULL ORDER BY started DESC LIMIT 1`).get(owner, exam.id, mode, language);
      if (previous && settled(previous, exam, started).finished === null) return previous;
      const id = randomUUID();
      db.prepare('INSERT INTO attempts(id,owner,exam_id,language,started,deadline,mode,key_version) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, owner, exam.id, language, started, started + exam.meta.duration * 60_000, mode, exam.meta.keyVersion);
      return get.get(id, owner);
    });
    return view(attempt, exam);
  }

  function validateState(input, attempt, exam) {
    if (!input || typeof input !== 'object') fail(400, 'Dados da tentativa inválidos.');
    if (input.revision !== attempt.revision) fail(409, 'A tentativa foi atualizada em outra aba.');
    const rows = new Map(attemptQuestions(exam, attempt).map(row => [row.id, row]));
    const answers = input.answers;
    const openAnswers = input.openAnswers ?? decode(attempt.open_answers);
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    if (!object(answers) || !object(openAnswers) ||
        !Object.entries(answers).every(([key, value]) => rows.has(key) && !isDiscursive(rows.get(key)) &&
          typeof value === 'string' && value.length === 1 && (exam.meta.alternatives || 'ABCDE').includes(value)) ||
        !Object.entries(openAnswers).every(([key, value]) => rows.has(key) && isDiscursive(rows.get(key)) &&
          typeof value === 'string' && value.length <= 6000) ||
        !Array.isArray(input.marked) || !input.marked.every(key => rows.has(key)) ||
        typeof input.essay !== 'string' || input.essay.length > 30000 ||
        !(rows.has(input.current) || input.current === '' || (exam.meta.essay && input.current === 'essay'))) {
      fail(400, 'Dados da tentativa inválidos.');
    }
    return encode(Object.fromEntries(Object.entries(openAnswers).filter(([, value]) => value.trim())));
  }

  function write(id, owner, action, input) {
    const { exam } = load(id, owner);
    const result = transaction(db, () => {
      const now = clock();
      let attempt = settled(requireAttempt(id, owner), exam, now);
      if (action === 'self-assessment') {
        if (attempt.finished === null) fail(409, 'Entregue a prova antes de se autoavaliar.');
        const question = attemptQuestions(exam, attempt).find(row => row.id === input?.question);
        if (!question || !isDiscursive(question) || !['complete', 'partial', 'review', ''].includes(input.rating)) {
          fail(400, 'Autoavaliação inválida.');
        }
        const assessment = decode(attempt.self_review);
        if (input.rating) assessment[question.id] = input.rating;
        else delete assessment[question.id];
        db.prepare('UPDATE attempts SET self_review=? WHERE id=?').run(encode(assessment), id);
        return requireAttempt(id, owner);
      }
      if (attempt.finished !== null) return attempt;
      if (['pause', 'resume', 'check'].includes(action) && attempt.mode !== free) fail(409, 'Disponível somente no treino livre.');
      if (action === 'pause') {
        if (attempt.paused_at === null) db.prepare('UPDATE attempts SET paused_at=? WHERE id=?').run(now, id);
        return requireAttempt(id, owner);
      }
      if (action === 'resume') {
        if (attempt.paused_at !== null) db.prepare('UPDATE attempts SET paused_ms=paused_ms+?-paused_at,paused_at=NULL WHERE id=?').run(now, id);
        return requireAttempt(id, owner);
      }
      if (action === 'check') {
        const question = attemptQuestions(exam, attempt).find(row => row.id === input?.question);
        const answer = question ? decode(attempt.answers)[question.id] : null;
        if (!question || isDiscursive(question) || !answer || attempt.paused_at !== null) fail(400, 'Salve uma alternativa antes de corrigir.');
        return { feedback: { answer, key: question.key, source: exam.meta.keySource, invalid: question.key === 'X' } };
      }
      if (attempt.paused_at !== null && action !== 'finish') fail(409, 'Retome o treino para alterar as respostas.');
      const openAnswers = validateState(input, attempt, exam);
      save.run(encode(input.answers), encode([...new Set(input.marked)]),
        exam.meta.essay ? input.essay : '', openAnswers, input.current, id);
      attempt = requireAttempt(id, owner);
      if (action === 'finish') {
        if (attempt.paused_at !== null) {
          db.prepare('UPDATE attempts SET paused_ms=paused_ms+?-paused_at,paused_at=NULL WHERE id=?').run(now, id);
          attempt = requireAttempt(id, owner);
        }
        return complete(attempt, exam, now);
      }
      return attempt;
    });
    return result.feedback ? result : view(result, exam);
  }

  function sweep() {
    const expired = db.prepare("SELECT id,owner FROM attempts WHERE finished IS NULL AND mode='timed' AND deadline<=?").all(clock());
    for (const { id, owner } of expired) load(id, owner);
  }

  function backfill() {
    const rows = db.prepare(`SELECT a.id,a.owner,a.exam_id FROM attempts a
      LEFT JOIN attempt_grades g ON g.attempt_id=a.id WHERE a.finished IS NOT NULL ORDER BY a.finished,a.rowid`).all();
    for (const { id, owner, exam_id } of rows) {
      const exam = getExam(exam_id, owner);
      if (getGrade.get(id)?.key_version === exam.meta.keyVersion) continue;
      transaction(db, () => syncResult(requireAttempt(id, owner), exam));
    }
    sweep();
  }

  function list(owner) {
    return db.prepare('SELECT id FROM attempts WHERE owner=? ORDER BY started DESC,rowid DESC').all(owner)
      .map(({ id }) => {
        const { attempt, exam } = load(id, owner);
        const result = attempt.finished === null ? null : resultFor(attempt, exam);
        return { ...summary(attempt, exam),
          result: result && { overall: result.overall, areas: result.areas, discursive: result.discursive.length }
        };
      });
  }

  return { start, load, view, write, list, sweep, backfill };
}
