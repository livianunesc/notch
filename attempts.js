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
  if (db.isTransaction) return work();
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
  if (attempt.question_snapshot && exam.meta.studyKind !== 'short') return decode(attempt.question_snapshot);
  return decode(exam.questions).filter(question => !question.language || question.language === attempt.language);
}

const selectors = ["mode TEXT NOT NULL DEFAULT 'timed'", 'paused_at INTEGER', 'paused_ms INTEGER NOT NULL DEFAULT 0',
  "open_answers TEXT NOT NULL DEFAULT '{}'", "self_review TEXT NOT NULL DEFAULT '{}'", 'key_version TEXT',
  'room_id TEXT', 'question_snapshot TEXT', 'essay_allowed INTEGER', 'started_as_guest INTEGER NOT NULL DEFAULT 0'];

export function migrateAttempts(db) {
  const existing = new Set(db.prepare('PRAGMA table_info(attempts)').all().map(column => column.name));
  for (const column of selectors) {
    if (!existing.has(column.split(' ')[0])) db.exec('ALTER TABLE attempts ADD COLUMN ' + column);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS attempts_deadline ON attempts(deadline) WHERE finished IS NULL AND mode='timed';
    CREATE UNIQUE INDEX IF NOT EXISTS attempts_room_owner ON attempts(room_id,owner) WHERE room_id IS NOT NULL;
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

export function createAttempts(db, { clock, getExam, publicExam, profiles, revision, agenda, pilot, mayReveal = () => true, completeRoomCommitment }) {
  const revealed = attempt => attempt.finished !== null && (!attempt.room_id || mayReveal(attempt.room_id));
  const versionFor = (attempt, exam) => attempt.question_snapshot && exam.meta.studyKind !== 'short'
    ? attempt.key_version ?? exam.meta.keyVersion : exam.meta.keyVersion;
  const hasEssay = (attempt, exam) => attempt.essay_allowed == null ? exam.meta.essay : !!attempt.essay_allowed;
  const get = db.prepare('SELECT * FROM attempts WHERE id=? AND owner=?');
  const markFinished = db.prepare('UPDATE attempts SET finished=?, paused_at=NULL, key_version=? WHERE id=? AND finished IS NULL');
  const save = db.prepare(`UPDATE attempts SET answers=?, marked=?, essay=?, open_answers=?, current=?, revision=revision+1
    WHERE id=? AND finished IS NULL`);
  const getGrade = db.prepare('SELECT key_version FROM attempt_grades WHERE attempt_id=?');
  const saveGrade = db.prepare(`INSERT INTO attempt_grades VALUES(?,?,?)
    ON CONFLICT(attempt_id) DO UPDATE SET key_version=excluded.key_version,score=excluded.score`);
  const addAttempt = db.prepare(`INSERT INTO attempts
    (id,owner,exam_id,language,started,deadline,mode,key_version,room_id,question_snapshot,essay_allowed,started_as_guest)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);

  function insert({ owner, exam, language = '', started, deadline, mode, version = exam.meta.keyVersion, room = null, snapshot = null, essay = null }) {
    const id = randomUUID();
    addAttempt.run(id, owner, exam.id, language, started, deadline, mode, version, room,
      snapshot ? encode(snapshot) : null, essay == null ? null : +essay, +!owner.startsWith('account:'));
    return get.get(id, owner);
  }

  const saveAudit = db.prepare('INSERT OR IGNORE INTO attempt_grade_history VALUES(?,?,?,?)');

  function resultFor(attempt, exam) {
    const result = report(attemptQuestions(exam, attempt), decode(attempt.answers),
      decode(attempt.open_answers), decode(attempt.self_review));
    const previous = !attempt.room_id && db.prepare(`SELECT g.score FROM attempts a JOIN attempt_grades g ON a.id=g.attempt_id
      WHERE a.owner=? AND a.exam_id=? AND a.language=? AND a.mode=? AND a.id<>? AND a.finished<=?
      AND a.room_id IS NULL AND a.started<=? ORDER BY a.finished DESC, a.rowid DESC LIMIT 1`)
      .get(attempt.owner, exam.id, attempt.language, attempt.mode, attempt.id, attempt.finished, attempt.started);
    const { correct, total } = result.overall;
    const reference = previous ? decode(previous.score) : null;
    const firstScore = db.prepare('SELECT key_version,score FROM attempt_grade_history WHERE attempt_id=? ORDER BY scored_at,rowid LIMIT 1').get(attempt.id);
    return { ...result, highlight: isHighlight(result.overall),
      originalScore: firstScore && firstScore.key_version !== versionFor(attempt, exam) ? decode(firstScore.score) : null,
      evolution: total && reference?.total ? 100 * (correct / total - reference.correct / reference.total) : null };
  }

  function syncResult(attempt, exam) {
    if (!revealed(attempt)) return;
    const version = versionFor(attempt, exam);
    const previous = getGrade.get(attempt.id);
    if (previous?.key_version === version) return;
    const rows = attemptQuestions(exam, attempt);
    const result = report(rows, decode(attempt.answers), decode(attempt.open_answers), decode(attempt.self_review));
    const stats = encode(result.overall);
    db.prepare('UPDATE attempts SET key_version=? WHERE id=?').run(version, attempt.id);
    saveGrade.run(attempt.id, version, stats);
    saveAudit.run(attempt.id, version, clock(), stats);
    const settlement = { ...attempt, key_version: version };
    const comparisonId = attempt.room_id
      ? createHash('sha256').update(encode([exam.id, attempt.language, version, rows.map(row => row.id)])).digest('hex') : null;
    const reportExam = comparisonId ? { ...exam, owner: '@private-room', meta: { ...exam.meta, comparisonId } } : exam;
    profiles?.recordResult(settlement, reportExam, result);
    revision?.recordAttempt(settlement, { ...reportExam, meta: { ...reportExam.meta, keyVersion: version } }, rows);
    if (exam.meta.studyKind === 'short') {
      pilot?.record('short-complete', attempt.id, { at: attempt.finished, guest: !!attempt.started_as_guest });
    }
    const worked = Object.keys(decode(attempt.answers)).length || Object.keys(decode(attempt.open_answers)).length || attempt.essay.trim();
    const kind = attempt.room_id ? completeRoomCommitment?.(attempt.room_id, attempt.owner) : null;
    if (worked && kind === 'review') {
      agenda?.recordActivity(attempt.owner, { kind: 'group-revision-complete', at: attempt.finished, ref: attempt.id });
    } else if (worked && attempt.mode === timed && exam.owner === '@official' && (!attempt.room_id || kind === 'full')) {
      agenda?.recordActivity(attempt.owner, { kind: 'exam-complete', at: attempt.finished, ref: attempt.id });
    }
  }

  function complete(attempt, exam, finished) {
    if (markFinished.run(finished, versionFor(attempt, exam), attempt.id).changes) {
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

  function currentExam(examId, owner) {
    const exam = getExam(examId, owner);
    if (exam.meta.studyKind !== 'short') return exam;
    const original = new Map();
    const rows = decode(exam.questions).map(row => {
      if (!row.source) return row;
      const { examId, questionId } = row.source;
      if (!original.has(examId)) {
        const referenced = getExam(examId, owner);
        original.set(examId, new Map(decode(referenced.questions).map(item => [item.id, item])));
      }
      const corrected = original.get(examId).get(questionId);
      return corrected ? { ...row, key: corrected.key } : row;
    });
    const keyVersion = createHash('sha256').update(encode(rows.map(({ id, key }) => [id, key]))).digest('hex');
    return { ...exam, questions: encode(rows), meta: { ...exam.meta, keyVersion } };
  }

  function load(id, owner) {
    const attempt = requireAttempt(id, owner);
    const exam = currentExam(attempt.exam_id, owner);
    if (attempt.finished === null && attempt.mode === timed && attempt.deadline <= clock()) {
      return { attempt: transaction(db, () => settled(requireAttempt(id, owner), exam)), exam };
    }
    if (revealed(attempt) && getGrade.get(id)?.key_version !== versionFor(attempt, exam)) {
      transaction(db, () => syncResult(attempt, exam));
    }
    return { attempt, exam };
  }

  function summary(attempt, exam) {
    const rows = attemptQuestions(exam, attempt);
    const record = publicExam(exam, revealed(attempt));
    record.meta = { ...record.meta, count: rows.length, essay: hasEssay(attempt, exam) };
    const repeated = !!db.prepare(`SELECT 1 AS prior FROM attempts
      WHERE owner=? AND exam_id=? AND started<=? AND rowid < (SELECT rowid FROM attempts WHERE id=?)
      AND finished IS NOT NULL LIMIT 1`).get(attempt.owner, exam.id, attempt.started, attempt.id);
    return {
      id: attempt.id, exam: record, mode: attempt.mode, started: attempt.started,
      deadline: attempt.mode === timed ? attempt.deadline : null,
      expired: attempt.finished === attempt.deadline && attempt.mode === timed,
      finished: attempt.finished, roomId: attempt.room_id, awaitingRoom: attempt.finished !== null && !revealed(attempt), pausedAt: attempt.paused_at, elapsed: elapsedTime(attempt, clock()),
      current: attempt.current, language: attempt.language, comparison: attempt.room_id ? attempt.room_id : exam.id,
      questionNumber: rows.find(row => row.id === attempt.current)?.number ?? rows[0]?.number ?? null,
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
      result: revealed(attempt) ? resultFor(attempt, exam) : null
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
        AND language=? AND room_id IS NULL AND finished IS NULL ORDER BY started DESC LIMIT 1`).get(owner, exam.id, mode, language);
      if (previous && settled(previous, exam, started).finished === null) return previous;
      return insert({ owner, exam, language, started, deadline: started + exam.meta.duration * 60_000, mode });
    });
    return view(attempt, exam);
  }

  function startShort(owner, { durationMinutes, mode, selection }) {
    if (!Array.isArray(selection) || !selection.length || selection.length > 15 || ![timed, free].includes(mode) ||
        !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) fail(400, 'Seleção curta inválida.');
    const rows = [];
    const keys = new Set();
    const exams = new Map();
    for (const [index, ref] of selection.entries()) {
      const identity = ref.examId + ':' + ref.questionId;
      if (keys.has(identity)) fail(400, 'Uma questão foi selecionada duas vezes.');
      keys.add(identity);
      if (!exams.has(ref.examId)) exams.set(ref.examId, getExam(ref.examId, owner));
      const exam = exams.get(ref.examId);
      const row = decode(exam.questions).find(item => item.id === ref.questionId);
      if (exam.status !== 'published' || exam.meta.studyKind === 'short' || !row || isDiscursive(row) || !/^[A-E]$/.test(row.key)) {
        fail(400, 'A seleção inclui uma questão indisponível.');
      }
      rows.push({ ...row, id: String(index + 1), number: index + 1, language: '',
        alternatives: exam.meta.alternatives || 'ABCDE', source: { examId: exam.id, questionId: row.id, number: row.number,
          title: exam.meta.exam + ' ' + exam.meta.year, keyVersion: exam.meta.keyVersion } });
    }
    const selectionKey = createHash('sha256').update(encode([durationMinutes, rows.map(row => row.source)])).digest('hex');
    return transaction(db, () => {
      const identity = 'short:' + selectionKey;
      let entry = db.prepare('SELECT id FROM exams WHERE owner=? AND identity=?').get(owner, identity);
      if (!entry) {
        const id = randomUUID();
        const meta = { institution: 'Notch', exam: 'Treino curto', studyKind: 'short', duration: durationMinutes,
          count: rows.length, essay: false, version: 'Seleção de ' + rows.length + ' questões', format: 'objective',
          scoring: 'Acertos entre as questões válidas desta seleção.' };
        db.prepare(`INSERT INTO exams(id,owner,identity,meta,status,booklet,answer_key,booklet_hash,key_hash,page_count,essay_page,questions)
          VALUES(?,?,?,?,'published',?,?,?, ?,0,NULL,?)`).run(id,owner,identity,encode(meta),
          Buffer.alloc(0),Buffer.alloc(0),selectionKey,selectionKey,encode(rows));
        entry = { id };
      }
      const exam = currentExam(entry.id, owner);
      const started = clock();
      const existing = db.prepare(`SELECT * FROM attempts WHERE owner=? AND exam_id=? AND mode=?
        AND finished IS NULL ORDER BY started DESC LIMIT 1`).get(owner, entry.id, mode);
      if (existing && settled(existing, exam, started).finished === null) return view(existing, exam);
      const attempt = insert({ owner, exam, started, deadline: started + durationMinutes * 60_000, mode });
      return view(attempt, exam);
    });
  }

  function startRoom(exam, owner, options) {
    const { roomId, language, started, deadline, questionIds, questionSnapshot, keyVersion, includeEssay } = options;
    return transaction(db, () => {
      const prior = db.prepare('SELECT * FROM attempts WHERE owner=? AND room_id=?').get(owner, roomId);
      if (prior) return view(settled(prior, exam), exam);
      const now = clock();
      if (now < started || now >= deadline) fail(409, 'A prova da sala não está em andamento.');
      if (!Array.isArray(questionSnapshot) || !questionSnapshot.length ||
          questionSnapshot.map(row => row.id).join(',') !== questionIds.join(',')) fail(409, 'A seleção da sala está incompleta.');
      const attempt = insert({ owner, exam, language, started, deadline, mode: timed, version: keyVersion,
        room: roomId, snapshot: questionSnapshot, essay: includeEssay });
      return view(attempt, exam);
    });
  }

  function restart(id, owner) {
    const { attempt, exam } = load(id, owner);
    if (!revealed(attempt)) fail(409, 'Aguarde a liberação do resultado.');
    const started = clock();
    return transaction(db, () => view(insert({ owner, exam, language: attempt.language, started, mode: free,
      deadline: started + exam.meta.duration * 60_000, snapshot: attemptQuestions(exam, attempt),
      version: versionFor(attempt, exam), essay: hasEssay(attempt, exam) }), exam));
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
          typeof value === 'string' && value.length === 1 && (rows.get(key).alternatives || exam.meta.alternatives || 'ABCDE').includes(value)) ||
        !Object.entries(openAnswers).every(([key, value]) => rows.has(key) && isDiscursive(rows.get(key)) &&
          typeof value === 'string' && value.length <= 6000) ||
        !Array.isArray(input.marked) || !input.marked.every(key => rows.has(key)) ||
        typeof input.essay !== 'string' || input.essay.length > 30000 ||
        !(rows.has(input.current) || input.current === '' || (hasEssay(attempt, exam) && input.current === 'essay'))) {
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
        if (!revealed(attempt)) fail(409, 'Aguarde a liberação do resultado antes de se autoavaliar.');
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
      const previous = decode(attempt.answers);
      const previousOpen = decode(attempt.open_answers);
      const effectiveOpen = decode(openAnswers);
      const newAnswer = Object.entries(input.answers).some(([key,value]) => previous[key] !== value) ||
        Object.entries(effectiveOpen).some(([key,value]) => previousOpen[key] !== value) ||
        hasEssay(attempt, exam) && input.essay.trim() && input.essay !== attempt.essay;
      save.run(encode(input.answers), encode([...new Set(input.marked)]),
        hasEssay(attempt, exam) ? input.essay : '', openAnswers, input.current, id);
      attempt = requireAttempt(id, owner);
      if (newAnswer) agenda?.recordActivity(owner, { kind: 'answer', at: now, ref: id + ':' + attempt.revision });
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
    const pending = db.prepare(`SELECT a.id,a.owner FROM attempts a LEFT JOIN attempt_grades g ON a.id=g.attempt_id
      WHERE a.room_id IS NOT NULL AND a.finished IS NOT NULL AND g.attempt_id IS NULL`).all();
    for (const { id, owner } of pending) load(id, owner);
  }

  function backfill() {
    const rows = db.prepare(`SELECT a.id,a.owner,a.exam_id FROM attempts a
      LEFT JOIN attempt_grades g ON g.attempt_id=a.id WHERE a.finished IS NOT NULL ORDER BY a.finished,a.rowid`).all();
    for (const { id, owner, exam_id } of rows) {
      const exam = currentExam(exam_id, owner);
      const attempt = requireAttempt(id, owner);
      if (getGrade.get(id)?.key_version === versionFor(attempt, exam)) continue;
      transaction(db, () => syncResult(attempt, exam));
    }
    sweep();
  }

  function list(owner) {
    return db.prepare('SELECT id FROM attempts WHERE owner=? ORDER BY started DESC,rowid DESC').all(owner)
      .map(({ id }) => {
        const { attempt, exam } = load(id, owner);
        const result = revealed(attempt) ? resultFor(attempt, exam) : null;
        return { ...summary(attempt, exam),
          result: result && { overall: result.overall, areas: result.areas, discursive: result.discursive.length }
        };
      });
  }

  return { start, startShort, startRoom, restart, revealed, load, view, write, list, sweep, backfill };
}
