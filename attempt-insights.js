import { createHash, timingSafeEqual } from 'node:crypto';
import { attemptQuestions } from './attempts.js';

const parse = JSON.parse;
const text = JSON.stringify;
const blankSheet = () => ({ paper: 'plain', strokes: [], highlights: {}, textHighlights: {}, eliminated: [], guess: false, note: '' });
const categories = { visible: 'visibleMs', hidden: 'hiddenMs', paused: 'pausedMs', essay: 'essayMs' };
const reportReasons = ['imagem', 'enunciado', 'alternativas', 'gabarito', 'classificacao', 'outro'];
const pilotKinds = ['short-complete', 'replay-open', 'revision-complete', 'new-question-opened', 'new-question-confirmed'];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function validObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function validStroke(stroke) {
  return validObject(stroke) && ['pen', 'eraser', 'highlight'].includes(stroke.tool) &&
    typeof stroke.color === 'string' && /^#[0-9a-f]{6}$/i.test(stroke.color) &&
    typeof stroke.width === 'number' && stroke.width > 0 && stroke.width <= 0.25 &&
    Array.isArray(stroke.points) && stroke.points.length >= 2 && stroke.points.length <= 2048 && stroke.points.length % 2 === 0 &&
    stroke.points.every(point => typeof point === 'number' && point >= 0 && point <= 1);
}

function validateSheet(input, attempt) {
  const { paper, strokes, highlights, textHighlights, eliminated, guess, note } = input ?? {};
  const validSegments = (segments, valid) => validObject(segments) && Object.entries(segments).every(([key, rows]) =>
    /^\d{1,3}$/.test(key) && Array.isArray(rows) && rows.length <= 250 && rows.every(valid));
  const validRange = range => validObject(range) && Number.isInteger(range.start) && Number.isInteger(range.end) &&
    range.start >= 0 && range.end > range.start && range.end <= 30000;
  if (!['plain', 'grid'].includes(paper) || !Array.isArray(strokes) || strokes.length > 500 || !strokes.every(validStroke) ||
      !validSegments(highlights, validStroke) || !validSegments(textHighlights, validRange) ||
      !Array.isArray(eliminated) || eliminated.length > 5 || eliminated.some(value => typeof value !== 'string' || !/^[A-E]$/.test(value)) ||
      typeof guess !== 'boolean' || typeof note !== 'string' || note.length > 6000) {
    fail(400, 'Não foi possível salvar a folha. Confira os dados da anotação.');
  }
  return { paper, strokes, highlights, textHighlights, eliminated: [...new Set(eliminated)], guess: attempt.mode === 'free' && guess, note };
}

function calculate(attempt, rows, events, versionAt) {
  const end = attempt.finished;
  const wall = Math.max(0, end - attempt.started);
  const qids = new Set(rows.map(row => row.id));
  const answers = parse(attempt.answers);
  const questions = new Map(rows.map(row => [row.id, {
    id: row.id, visits: 0, visibleMs: 0, changes: 0, clears: 0, finalAnswer: answers[row.id] ?? null
  }]));
  const time = { visibleMs: 0, hiddenMs: 0, pausedMs: 0, essayMs: 0, unmeasuredMs: wall };
  const eventChoices = new Map();
  const history = [];
  let current = null;
  for (const event of events) {
    if (event.kind === 'span') continue;
    const id = event.question_id;
    const item = questions.get(id);
    if (event.kind === 'visit') {
      current = id;
      if (item) item.visits++;
    } else if (event.kind === 'selection' && item) {
      const previous = eventChoices.get(id);
      if (previous && previous !== event.value) item.changes++;
      eventChoices.set(id, event.value);
    } else if (event.kind === 'clear' && item) {
      if (eventChoices.has(id)) item.clears++;
      eventChoices.delete(id);
    }
    history.push({ at: event.at, current, kind: event.kind, questionId: id, value: event.value });
  }
  const intervals = events.filter(event => event.kind === 'span' && event.span_start < end);
  const boundaries = intervals.flatMap(event => [
    { at: Math.max(event.span_start, attempt.started), start: true, event },
    { at: Math.min(end, event.at), start: false, event }
  ]).sort((a, b) => a.at - b.at);
  const active = new Set();
  const priority = { hidden: 0, visible: 1, essay: 1, paused: 2 };
  let last = attempt.started;
  for (const boundary of boundaries) {
    const duration = boundary.at - last;
    if (duration > 0 && active.size) {
      let representative;
      for (const span of active) {
        if (!representative || priority[span.value] > priority[representative.value] ||
            priority[span.value] === priority[representative.value] && span.span_start > representative.span_start) representative = span;
      }
      time[categories[representative.value]] += duration;
      time.unmeasuredMs -= duration;
      const item = questions.get(representative.question_id);
      if (representative.value === 'visible' && item) item.visibleMs += duration;
    }
    if (boundary.start) active.add(boundary.event);
    else active.delete(boundary.event);
    last = boundary.at;
  }
  const marks = [0];
  const step = (rows[0]?.source && !attempt.room_id ? 15 : 30) * 60_000;
  for (let elapsed = step; elapsed < wall; elapsed += step) {
    marks.push(elapsed);
    // Free practice can remain open for weeks. Avoid rendering an unbounded number of points.
    if (marks.length >= 96) break;
  }
  if (wall) marks.push(wall);
  let eventIndex = 0;
  const state = new Map();
  let displayed = null;
  const points = marks.map(elapsedMs => {
    const at = attempt.started + elapsedMs;
    while (history[eventIndex]?.at <= at) {
      const event = history[eventIndex++];
      if (event.kind === 'visit') displayed = event.current;
      if (event.kind === 'selection') state.set(event.questionId, event.value);
      else if (event.kind === 'clear') state.delete(event.questionId);
    }
    const questionId = qids.has(displayed) || displayed === 'essay' ? displayed : null;
    return { at, elapsedMs, questionId, answer: state.get(questionId) ?? null,
      annotation: questionId ? versionAt(questionId, at) : null };
  });
  return { available: events.length > 0, questions: [...questions.values()], time, points };
}

export function createPilot(db, clock) {
  db.exec(`CREATE TABLE IF NOT EXISTS notch_pilot_events (
    kind TEXT NOT NULL, event_key TEXT NOT NULL, happened INTEGER NOT NULL, visitor INTEGER NOT NULL,
    PRIMARY KEY(kind,event_key)
  )`);
  const insert = db.prepare('INSERT OR IGNORE INTO notch_pilot_events VALUES(?,?,?,?)');
  return {
    record(kind, id, { at = clock(), guest = false } = {}) {
      if (!pilotKinds.includes(kind) || typeof id !== 'string') return;
      insert.run(kind, createHash('sha256').update(id).digest('hex'), at, +guest);
    },
    aggregate(authorization) {
      const token = process.env.NOTCH_MODERATION_TOKEN;
      if (!token || token.length < 24) fail(404, 'Métricas indisponíveis.');
      const incoming = Buffer.from(String(authorization ?? ''));
      const expected = Buffer.from('Bearer ' + token);
      if (incoming.length !== expected.length || !timingSafeEqual(incoming, expected)) fail(403, 'Acesso negado.');
      return db.prepare('SELECT kind,COUNT(*) AS total,SUM(visitor) AS visitors FROM notch_pilot_events GROUP BY kind ORDER BY kind').all();
    }
  };
}

export function createAttemptInsights(db, { clock, getAttempt, mayReveal, pilot, findEquivalent, launchShort }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notch_attempt_events (
      attempt_id TEXT NOT NULL, tab TEXT NOT NULL, seq INTEGER NOT NULL,
      kind TEXT NOT NULL, question_id TEXT, value TEXT, span_start INTEGER, at INTEGER NOT NULL,
      PRIMARY KEY(attempt_id,tab,seq)
    );
    CREATE INDEX IF NOT EXISTS notch_attempt_events_timeline ON notch_attempt_events(attempt_id,at,tab,seq);
    CREATE TABLE IF NOT EXISTS notch_attempt_sheets (
      attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, revision INTEGER NOT NULL,
      state TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (attempt_id,question_id)
    );
    CREATE TABLE IF NOT EXISTS notch_attempt_sheet_history (
      attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, revision INTEGER NOT NULL,
      state TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (attempt_id,question_id,revision)
    );
    CREATE INDEX IF NOT EXISTS notch_attempt_sheet_stamp ON notch_attempt_sheet_history(attempt_id,question_id,updated);
    CREATE TABLE IF NOT EXISTS notch_attempt_reflections (
      attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, motive TEXT NOT NULL, PRIMARY KEY(attempt_id,question_id)
    );
    CREATE TABLE IF NOT EXISTS notch_item_reports (
      attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, reason TEXT NOT NULL,
      note TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(attempt_id,question_id,reason)
    );
  `);
  const eventsFor = db.prepare('SELECT * FROM notch_attempt_events WHERE attempt_id=? ORDER BY at,tab,seq');
  const addEvent = db.prepare('INSERT OR IGNORE INTO notch_attempt_events VALUES(?,?,?,?,?,?,?,?)');
  const getSheet = db.prepare('SELECT revision,state,updated FROM notch_attempt_sheets WHERE attempt_id=? AND question_id=?');
  const getHistory = db.prepare(`SELECT state FROM notch_attempt_sheet_history WHERE attempt_id=? AND question_id=?
    AND updated<=? ORDER BY updated DESC,revision DESC LIMIT 1`);
  const replaceSheet = db.prepare(`INSERT INTO notch_attempt_sheets VALUES (?,?,?,?,?)
    ON CONFLICT(attempt_id,question_id) DO UPDATE SET revision=excluded.revision,state=excluded.state,updated=excluded.updated`);
  const addSheet = db.prepare('INSERT INTO notch_attempt_sheet_history VALUES(?,?,?,?,?)');
  const addReflection = db.prepare(`INSERT INTO notch_attempt_reflections VALUES(?,?,?)
    ON CONFLICT(attempt_id,question_id) DO UPDATE SET motive=excluded.motive`);
  const addReport = db.prepare(`INSERT INTO notch_item_reports VALUES(?,?,?,?,?)
    ON CONFLICT(attempt_id,question_id,reason) DO UPDATE SET note=excluded.note`);

  function append(attempt, rows, input) {
    if (!Array.isArray(input?.events) || input.events.length > 80) fail(400, 'Dados de medição inválidos.');
    const ids = new Set(rows.map(row => row.id));
    const end = Math.min(attempt.finished ?? clock(), attempt.mode === 'timed' ? attempt.deadline : clock());
    if (end < attempt.started) return { accepted: 0 };
    let accepted = 0;
    for (const event of input.events) {
      if (!validObject(event) || typeof event.tab !== 'string' || !/^[a-z0-9-]{8,55}$/.test(event.tab) || !Number.isInteger(event.seq) || event.seq < 0 || event.seq > 10_000_000 ||
          !Number.isSafeInteger(event.at) || event.at > end + 2500 || event.at < attempt.started - 2500) continue;
      const question = ids.has(event.questionId) || event.questionId === 'essay' ? event.questionId : null;
      let { kind, value } = event;
      const at = Math.max(attempt.started, Math.min(end, event.at));
      let from = null;
      if (kind === 'span') {
        if (!Object.hasOwn(categories, value) || !Number.isSafeInteger(event.from) || event.from >= event.at ||
            event.at - event.from > 60_000 || ((value === 'visible' || value === 'essay') && !question)) continue;
        from = Math.max(attempt.started, Math.min(at, event.from));
        if (at <= from) continue;
      } else if (kind === 'selection') {
        if (!ids.has(question) || typeof value !== 'string' || !/^[A-E]$/.test(value)) continue;
      } else if (kind === 'visit' || kind === 'clear') {
        if (!question || (kind === 'clear' && !ids.has(question))) continue;
        value = null;
      } else continue;
      accepted += addEvent.run(attempt.id, event.tab, event.seq, kind, question, value, from, at).changes;
    }
    return { accepted };
  }

  function sheet(id, question) {
    const row = getSheet.get(id, question);
    return row ? { ...row, state: parse(row.state) } : { revision: 0, state: blankSheet(), updated: null };
  }

  function getView(attempt, exam, rows) {
    const events = eventsFor.all(attempt.id);
    const result = calculate(attempt, rows, events, (question, at) => {
      const row = getHistory.get(attempt.id, question, at);
      return row ? parse(row.state) : null;
    });
    const reflections = db.prepare('SELECT question_id,motive FROM notch_attempt_reflections WHERE attempt_id=?').all(attempt.id);
    const revisited = result.questions.filter(question => question.visits > 1 && !question.finalAnswer);
    const source = rows.find(row => row.id === revisited[0]?.id);
    const subject = source?.subject || source?.area;
    const equivalent = source && findEquivalent?.(attempt.owner, {
      examId: source.source?.examId ?? exam.id, questionId: source.source?.questionId ?? source.id
    });
    return { ...result, reflections: Object.fromEntries(reflections.map(row => [row.question_id,row.motive])),
      recommendation: equivalent ? { label: 'Praticar com outra questão', skill: equivalent.skill,
        source: equivalent.source, reviewedAt: equivalent.reviewedAt, visits: revisited[0].visits } : source ? {
        label: 'Revisar no caderno', href: subject ? '#revisao/materia?nome=' + encodeURIComponent(subject) : '#revisao',
        visits: revisited[0].visits
      } : null, equivalent };
  }

  function access({ method, owner, id, action, questionId, input }) {
    const { attempt, exam } = getAttempt(id, owner);
    const rows = attemptQuestions(exam, attempt);
    const belongs = question => rows.some(row => row.id === question);
    const closed = attempt.finished !== null;
    const revealed = closed && (!attempt.room_id || mayReveal(attempt.room_id));
    if (action === 'events' && method === 'POST') return append(attempt, rows, input);
    if (action === 'annotations' && belongs(questionId)) {
      const old = sheet(id, questionId);
      if (method === 'GET') return old;
      const state = validateSheet(input?.state, attempt);
      const saved = text(state);
      if (saved === text(old.state)) return old;
      if (closed) fail(409, 'A folha da tentativa entregue está preservada. Abra um treino novo para anotar.');
      if (old.revision !== input?.revision) fail(409, 'A folha mudou em outro aparelho. Compare as duas versões.');
      const next = { revision: old.revision + 1, state, updated: clock() };
      db.exec('BEGIN IMMEDIATE');
      try {
        replaceSheet.run(id, questionId, next.revision, saved, next.updated);
        addSheet.run(id, questionId, next.revision, saved, next.updated);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return next;
    }
    if (action === 'report-item' && belongs(input?.questionId)) {
      if (!reportReasons.includes(input.reason) || (input.note != null && typeof input.note !== 'string') ||
          (input.note?.length ?? 0) > 800) fail(400, 'Selecione o problema encontrado.');
      addReport.run(id, input.questionId, input.reason, (input.note ?? '').trim(), clock());
      return { reported: true };
    }
    if (!revealed) fail(409, 'O relatório aparece depois da liberação do resultado.');
    if (action === 'insights' && method === 'GET') {
      const { equivalent, ...view } = getView(attempt, exam, rows);
      return view;
    }
    if (action === 'practice' && method === 'POST') {
      const { equivalent } = getView(attempt, exam, rows);
      if (!equivalent || !launchShort) fail(409, 'Ainda não há outra questão verificada para esta recomendação.');
      return launchShort(owner, { durationMinutes: 5, mode: 'free', selection: [equivalent] });
    }
    if (action === 'replay-open' && method === 'POST') {
      pilot.record('replay-open', id, { guest: Boolean(attempt.started_as_guest) });
      return { opened: true };
    }
    if (action === 'reflection' && method === 'POST' && belongs(input?.questionId)) {
      if (typeof input.motive !== 'string' || input.motive.length > 400) fail(400, 'Use até 400 caracteres.');
      addReflection.run(id, input.questionId, input.motive.trim());
      return { saved: true };
    }
    fail(404, 'Ferramenta indisponível.');
  }

  function shareableAnnotation(id, owner, questionId) {
    const { attempt, exam } = getAttempt(id, owner);
    if (attempt.finished === null || !attemptQuestions(exam, attempt).some(row => row.id === questionId)) return null;
    const { state } = sheet(id, questionId);
    if (!state.strokes.length) return null;
    return { strokes: state.strokes, paper: state.paper };
  }

  return { access, shareableAnnotation };
}
