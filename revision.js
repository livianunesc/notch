import { randomUUID } from 'node:crypto';
import { createRevisionConfirmations } from './revision-confirmations.js';

const minute = 60_000;
const modes = ['timer', 'pomodoro', 'stopwatch'];
const decode = JSON.parse;
const encode = JSON.stringify;
const languageSubject = { en: 'Inglês', es: 'Espanhol' };
const subjectFor = row => row.subject || languageSubject[row.language] || row.area || 'Conhecimentos gerais';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function inTransaction(db, work) {
  db.exec('SAVEPOINT revision_write');
  try {
    const result = work();
    db.exec('RELEASE revision_write');
    return result;
  } catch (error) {
    db.exec('ROLLBACK TO revision_write; RELEASE revision_write');
    throw error;
  }
}

function asMinutes(value, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > maximum) {
    fail(400, 'Informe uma duração válida em minutos.');
  }
  return number * minute;
}

export function reviewPlan(input) {
  if (!modes.includes(input.mode)) fail(400, 'Escolha Timer, Pomodoro ou Cronômetro.');
  if (input.mode === 'timer') return { mode: input.mode, focus: asMinutes(input.minutes, 720), rest: 0, cycles: 1 };
  if (input.mode === 'stopwatch') return { mode: input.mode, focus: 0, rest: 0, cycles: 1 };
  const cycles = Number(input.cycles);
  if (!Number.isInteger(cycles) || cycles < 1 || cycles > 12) fail(400, 'Escolha entre um e doze ciclos.');
  return { mode: input.mode, focus: asMinutes(input.focusMinutes, 180), rest: asMinutes(input.restMinutes, 120), cycles };
}

export function reviewClock(plan, start) {
  return { ...plan, phase: 'focus', phaseAt: start, cycle: 1, focusMs: 0, blockMs: 0, finished: null,
    transitions: [{ phase: 'focus', at: start }] };
}

function setPhase(state, phase, time) {
  state.phase = phase;
  state.phaseAt = time;
  state.transitions.push({ phase, at: time });
}

function spendFocus(state, time) {
  const elapsed = Math.max(0, time - state.phaseAt);
  state.blockMs += elapsed;
  state.focusMs += elapsed;
}

function finishClock(state, time) {
  if (state.phase === 'focus') spendFocus(state, time);
  state.finished = time;
  setPhase(state, 'finished', time);
}

export function advanceReviewClock(state, now) {
  if (state.phase === 'focus' && state.focus) {
    const limit = state.phaseAt + state.focus - state.blockMs;
    if (now >= limit) {
      if (state.mode === 'pomodoro' && state.cycle < state.cycles) {
        spendFocus(state, limit);
        setPhase(state, 'rest', limit);
      } else {
        finishClock(state, limit);
      }
    }
  }
  if (state.phase === 'rest' && now >= state.phaseAt + state.rest) {
    setPhase(state, 'ready', state.phaseAt + state.rest);
  }
  return state;
}

function changePhase(state, action, now) {
  if (action === 'finish') {
    finishClock(state, now);
  } else if (action === 'pause' && state.phase === 'focus') {
    spendFocus(state, now);
    setPhase(state, 'pause', now);
  } else if (action === 'resume' && state.phase === 'pause') {
    setPhase(state, 'focus', now);
  } else if (action === 'next' && state.phase === 'ready') {
    state.blockMs = 0;
    state.cycle++;
    setPhase(state, 'focus', now);
  } else {
    fail(409, 'A etapa da revisão mudou. Atualize para continuar.');
  }
}

function clockView(state, now) {
  const elapsed = state.phase === 'focus' ? Math.max(0, now - state.phaseAt) : 0;
  const remaining = state.phase === 'rest' ? Math.max(0, state.phaseAt + state.rest - now) :
    state.focus ? Math.max(0, state.focus - state.blockMs - elapsed) : null;
  return { ...state, remainingMs: remaining, focusMs: state.focusMs + elapsed, blockMs: state.blockMs + elapsed };
}

function formatExam(row, finished) {
  const meta = row.meta;
  return { id: row.examId, exam: meta.exam, institution: meta.institution, year: meta.year, day: meta.day,
    phase: meta.phase, version: meta.version, source: meta.bookletSource || null,
    ...(finished ? { keySource: meta.keySource || null } : {}),
    alternatives: meta.alternatives || 'ABCDE' };
}

function inputs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Dados da revisão inválidos.');
  return value;
}

export function createRevision(db, { clock = Date.now, findEquivalent, agenda, pilot, canRecordAttempt = () => true } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS revision_sources (
      attempt_id TEXT PRIMARY KEY, owner TEXT NOT NULL, version TEXT NOT NULL DEFAULT 'legacy'
    );
    CREATE TABLE IF NOT EXISTS revision_entries (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, exam_id TEXT NOT NULL, question_id TEXT NOT NULL,
      subject TEXT NOT NULL, state TEXT NOT NULL, first_pending INTEGER, last_wrong INTEGER,
      last_blank INTEGER, recovered INTEGER, recovery_origin TEXT, wrong_count INTEGER NOT NULL DEFAULT 0,
      last_answer TEXT, note TEXT NOT NULL DEFAULT '', UNIQUE(owner, exam_id, question_id)
    );
    CREATE INDEX IF NOT EXISTS revision_entries_owner ON revision_entries(owner,subject,state,first_pending);
    CREATE TABLE IF NOT EXISTS revision_events (
      entry_id TEXT NOT NULL REFERENCES revision_entries(id) ON DELETE CASCADE,
      origin TEXT NOT NULL, kind TEXT NOT NULL, event TEXT NOT NULL, answer TEXT, at INTEGER NOT NULL,
      PRIMARY KEY(entry_id,origin,kind)
    );
    CREATE INDEX IF NOT EXISTS revision_event_trail ON revision_events(entry_id,at);
    CREATE INDEX IF NOT EXISTS revision_event_origin ON revision_events(origin,kind);
    CREATE TABLE IF NOT EXISTS revision_sessions (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER,
      version INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, items TEXT NOT NULL,
      answers TEXT NOT NULL DEFAULT '{}', marked TEXT NOT NULL DEFAULT '[]', current TEXT NOT NULL,
      outcome TEXT
    );
    CREATE INDEX IF NOT EXISTS revision_sessions_owner ON revision_sessions(owner,finished,started);
    CREATE INDEX IF NOT EXISTS revision_sessions_live ON revision_sessions(finished) WHERE finished IS NULL;
  `);

  if (!db.prepare('PRAGMA table_info(revision_sources)').all().some(column => column.name === 'version')) {
    db.exec("ALTER TABLE revision_sources ADD COLUMN version TEXT NOT NULL DEFAULT 'legacy'");
  }
  if (!db.prepare('PRAGMA table_info(revision_entries)').all().some(column => column.name === 'recovery_origin')) {
    db.exec('ALTER TABLE revision_entries ADD COLUMN recovery_origin TEXT');
  }
  const confirmations = createRevisionConfirmations(db, { clock, findEquivalent, agenda, pilot });
  const receipt = db.prepare('SELECT owner,version FROM revision_sources WHERE attempt_id = ?');
  const saveReceipt = db.prepare(`INSERT INTO revision_sources (attempt_id,owner,version) VALUES (?,?,?)
    ON CONFLICT(attempt_id) DO UPDATE SET version=excluded.version, owner=excluded.owner`);
  const transferSources = db.prepare('UPDATE revision_sources SET owner=? WHERE owner=?');
  const transferEntries = db.prepare('UPDATE revision_entries SET owner=? WHERE owner=?');
  const transferSessions = db.prepare('UPDATE revision_sessions SET owner=? WHERE owner=?');
  const insertEntry = db.prepare(`INSERT INTO revision_entries
    (id,owner,exam_id,question_id,subject,state) VALUES (?,?,?,?,?,?) ON CONFLICT(owner,exam_id,question_id) DO UPDATE SET subject=excluded.subject`);
  const findEntryForQuestion = db.prepare('SELECT id FROM revision_entries WHERE owner=? AND exam_id=? AND question_id=?');
  const insertEvent = db.prepare(`INSERT INTO revision_events (entry_id,origin,kind,event,answer,at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(entry_id,origin,kind) DO NOTHING`);
  const saveWrong = db.prepare(`UPDATE revision_entries SET
    state=CASE WHEN recovered IS NULL OR ?1>=recovered THEN 'pending' ELSE state END,
    first_pending=CASE WHEN recovered IS NULL OR ?1>=recovered THEN MIN(COALESCE(first_pending,?1),?1) ELSE first_pending END,
    last_answer=CASE WHEN last_wrong IS NULL OR ?1>=last_wrong THEN ?2 ELSE last_answer END,
    last_wrong=MAX(COALESCE(last_wrong,?1),?1), wrong_count=wrong_count+1 WHERE id=?3`);
  const saveBlank = db.prepare('UPDATE revision_entries SET last_blank=MAX(COALESCE(last_blank,?1),?1) WHERE id=?2');
  const recover = db.prepare(`UPDATE revision_entries SET state='recovered', recovered=?, recovery_origin=?, first_pending=NULL
    WHERE id=? AND state='pending'`);
  const rowsForOwner = db.prepare(`SELECT * FROM revision_entries WHERE owner=?
    ORDER BY COALESCE(first_pending,last_blank,last_wrong,0), id`);
  const findExam = db.prepare('SELECT meta,questions FROM exams WHERE id=?');
  const findTransfers = db.prepare(`SELECT DISTINCT r.owner FROM revision_sources r
    JOIN attempts a ON a.id = r.attempt_id WHERE a.owner = ? AND r.owner != a.owner`);
  const findSources = db.prepare(`SELECT a.*, e.meta AS source_meta, e.questions AS source_questions
    FROM attempts a JOIN exams e ON a.exam_id = e.id
    LEFT JOIN revision_sources r ON r.attempt_id = a.id
    WHERE a.owner = ? AND a.finished IS NOT NULL
      AND (r.attempt_id IS NULL OR r.version != CAST(COALESCE(a.key_version,json_extract(e.meta,'$.keyVersion'),'legacy') AS TEXT))
    ORDER BY a.finished, a.id`);
  const findEntry = db.prepare('SELECT * FROM revision_entries WHERE id=? AND owner=?');
  const findEntryTrail = db.prepare(`SELECT origin,kind,event,answer,at
    FROM revision_events WHERE entry_id=? ORDER BY at DESC, origin`);
  const findHistoricalEvents = db.prepare(`SELECT * FROM revision_events WHERE entry_id=?
    ORDER BY at, CASE kind WHEN 'attempt' THEN 0 WHEN 'manual' THEN 1 ELSE 2 END, origin`);
  const findOrigin = db.prepare("SELECT entry_id FROM revision_events WHERE origin=? AND kind='attempt'");
  const removeOrigin = db.prepare("DELETE FROM revision_events WHERE origin=? AND kind='attempt'");
  const recalculateEntry = db.prepare(`UPDATE revision_entries SET state=?,first_pending=?,last_wrong=?,
    last_blank=?,recovered=?,recovery_origin=?,wrong_count=?,last_answer=? WHERE id=?`);
  const findSession = db.prepare('SELECT * FROM revision_sessions WHERE id=? AND owner=?');
  const allSessions = db.prepare('SELECT * FROM revision_sessions WHERE owner=? ORDER BY started DESC');
  const updateClock = db.prepare('UPDATE revision_sessions SET state=?, version=? WHERE id=?');
  const updateInputs = db.prepare(`UPDATE revision_sessions SET answers=?,marked=?,current=?,version=? WHERE id=?`);
  const complete = db.prepare(`UPDATE revision_sessions SET state=?,finished=?,outcome=?,version=? WHERE id=? AND finished IS NULL`);

  function transferOwner(old, owner) {
    if (old === owner || old.startsWith('account:')) return;
    confirmations.transferBookings(rowsForOwner.all(old).map(row => row.id), old, owner);
    transferSources.run(owner, old);
    transferEntries.run(owner, old);
    transferSessions.run(owner, old);
  }

  function event(entry, origin, kind, result, answer, at) {
    if (!insertEvent.run(entry, origin, kind, result, answer, at).changes) return false;
    if (result === 'wrong') saveWrong.run({ '1': at, '2': answer, '3': entry });
    if (result === 'blank') saveBlank.run({ '1': at, '2': entry });
    if (result === 'correct') return recover.run(at, origin, entry).changes > 0;
    return false;
  }

  function replayEntry(id, owner, keys) {
    const entry = findEntry.get(id, owner);
    if (!entry) return;
    const key = keys.get(entry.exam_id + '/' + entry.question_id);
    let state = 'archived';
    let first = null;
    let lastWrong = null;
    let lastBlank = null;
    let recovered = null;
    let recoveryOrigin = null;
    let wrongCount = 0;
    let answer = null;
    if (/^[A-E]$/.test(key || '')) {
      for (const prior of findHistoricalEvents.all(id)) {
        const outcome = prior.kind === 'review' && prior.answer ?
          (prior.answer === key ? 'correct' : 'wrong') : prior.event;
        if (outcome === 'blank') {
          lastBlank = prior.at;
          if (state === 'archived') state = 'blank';
        } else if (outcome === 'wrong') {
          first = first ?? prior.at;
          lastWrong = prior.at;
          answer = prior.answer;
          wrongCount++;
          state = 'pending';
        } else if (outcome === 'add' && state === 'blank') {
          first = prior.at;
          state = 'pending';
        } else if (outcome === 'correct' && state === 'pending') {
          first = null;
          recovered = prior.at;
          recoveryOrigin = prior.origin;
          state = 'recovered';
        }
      }
    }
    recalculateEntry.run(state, first, lastWrong, lastBlank, recovered, recoveryOrigin, wrongCount, answer, id);
    confirmations.cancelStale(findEntry.get(id, owner));
  }

  function recordAttempt(attempt, exam, sourceQuestions) {
    if (attempt.finished == null || !canRecordAttempt(attempt)) return;
    inTransaction(db, () => {
      const version = String(exam.meta?.keyVersion ?? 'legacy');
      const seen = receipt.get(attempt.id);
      if (seen && seen.owner !== attempt.owner) transferOwner(seen.owner, attempt.owner);
      if (seen?.version === version) return;
      const dirty = new Set(seen ? findOrigin.all(attempt.id).map(row => row.entry_id) : []);
      if (seen) removeOrigin.run(attempt.id);
      saveReceipt.run(attempt.id, attempt.owner, version);
      const answers = typeof attempt.answers === 'string' ? decode(attempt.answers) : (attempt.answers || {});
      for (const row of sourceQuestions) {
        if (row.type === 'discursive' || row.format === 'discursive' || !/^[A-E]$/.test(row.key || '')) continue;
        const answer = answers[row.id] ?? null;
        if (answer === row.key) continue;
        const examId = row.source?.examId ?? exam.id;
        const questionId = row.source?.questionId ?? row.id;
        insertEntry.run(randomUUID(), attempt.owner, examId, questionId, subjectFor(row), answer ? 'pending' : 'blank');
        const entry = findEntryForQuestion.get(attempt.owner, examId, questionId);
        event(entry.id, attempt.id, 'attempt', answer ? 'wrong' : 'blank', answer, attempt.finished);
        if (seen) dirty.add(entry.id);
        else if (answer) confirmations.cancelStale(findEntry.get(entry.id, attempt.owner));
      }
      if (dirty.size) {
        const keys = new Map(sourceQuestions.map(row =>
          [(row.source?.examId ?? exam.id) + '/' + (row.source?.questionId ?? row.id), row.key]));
        for (const id of dirty) replayEntry(id, attempt.owner, keys);
      }
    });
  }

  function sync(owner) {
    for (const old of findTransfers.all(owner)) inTransaction(db, () => transferOwner(old.owner, owner));
    for (const attempt of findSources.all(owner)) {
      const meta = decode(attempt.source_meta);
      meta.keyVersion = attempt.key_version ?? meta.keyVersion;
      recordAttempt(attempt, { id: attempt.exam_id, meta },
        decode(attempt.source_questions).filter(row => !row.language || row.language === attempt.language));
    }
  }

  function itemsFor(owner) {
    const exams = new Map();
    const items = [];
    for (const row of rowsForOwner.all(owner)) {
      if (row.state === 'archived') continue;
      if (!exams.has(row.exam_id)) {
        const exam = findExam.get(row.exam_id);
        exams.set(row.exam_id, exam ? {
          meta: decode(exam.meta), questions: new Map(decode(exam.questions).map(question => [question.id, question]))
        } : null);
      }
      const source = exams.get(row.exam_id);
      const question = source?.questions.get(row.question_id);
      if (!question || !/^[A-E]$/.test(question.key || '')) continue;
      const confirmation = confirmations.summarize(row);
      items.push({
        id: row.id, examId: row.exam_id, meta: source.meta, question, confirmation,
        subject: row.subject, state: confirmation?.status === 'confirmed' ? 'confirmed' : row.state,
        firstPending: row.first_pending, lastWrong: row.last_wrong,
        lastBlank: row.last_blank, recovered: row.recovered, wrongs: row.wrong_count,
        previous: row.last_answer, note: row.note
      });
    }
    return items;
  }

  function exposeItem(item, finished = false) {
    const { key, solution, explanation, expected, expectedAnswer, expectedSource, officialAnswer, criteria, ...question } = item.question;
    return { id: item.id, exam: formatExam(item, finished), subject: item.subject, question,
      ...(finished ? { key, previous: item.previous } : {}) };
  }

  function notebookItem(item, history = false) {
    const { exam, question } = exposeItem(item);
    return { id: item.id, exam, subject: item.subject, question,
      state: item.state, firstPending: item.firstPending, lastWrong: item.lastWrong, lastBlank: item.lastBlank,
      recoveredAt: item.recovered, wrongs: item.wrongs, note: item.note, confirmation: item.confirmation,
      ...(history ? { trail: findEntryTrail.all(item.id) } : {}) };
  }

  function finish(row, state) {
    const priorOutcome = row.outcome;
    if (row.finished !== null || priorOutcome) return row;
    const answers = decode(row.answers);
    const items = decode(row.items);
    let recovered = 0;
    const graded = items.map(item => {
      const answer = answers[item.id] ?? null;
      const status = !answer ? 'blank' : answer === item.question.key ? 'correct' : 'wrong';
      const refound = status !== 'blank' && event(item.id, row.id, 'review', status, answer, state.finished);
      if (refound) recovered++;
      if (status === 'wrong') confirmations.cancelStale(findEntry.get(item.id, row.owner));
      return { id: item.id, status, answer, ...(refound ? { refound: true } : {}) };
    });
    const outcome = { recovered, items: graded };
    row.finished = state.finished;
    row.outcome = encode(outcome);
    row.state = encode(state);
    row.version++;
    complete.run(row.state, row.finished, row.outcome, row.version, row.id);
    if (Object.keys(answers).length) {
      pilot?.record('revision-complete', row.id, { at: row.finished, guest: !row.owner.startsWith('account:') });
      agenda?.recordActivity(row.owner, { kind: 'revision-complete', at: row.finished, ref: row.id });
    }
    return row;
  }

  function refresh(row, now) {
    if (row.finished !== null) return row;
    const state = decode(row.state);
    const last = state.transitions.length;
    advanceReviewClock(state, now);
    if (state.finished !== null) return finish(row, state);
    if (last !== state.transitions.length) {
      row.state = encode(state);
      updateClock.run(row.state, ++row.version, row.id);
    }
    return row;
  }

  function sweep() {
    const sessions = db.prepare(`SELECT * FROM revision_sessions WHERE finished IS NULL
      AND json_extract(state,'$.phase') IN ('focus','rest') AND json_extract(state,'$.focus') > 0`).all();
    const now = clock();
    for (const row of sessions) inTransaction(db, () => {
      const current = findSession.get(row.id, row.owner);
      if (current) refresh(current, now);
    });
  }

  function sessionView(row) {
    const now = clock();
    const done = row.finished !== null;
    return {
      id: row.id, started: row.started, finished: row.finished, version: row.version, now,
      clock: clockView(decode(row.state), now), items: decode(row.items).map(item => exposeItem(item, done)),
      answers: decode(row.answers), marked: decode(row.marked), current: row.current,
      result: done ? decode(row.outcome) : null
    };
  }

  function summary(owner, subjectGoal) {
    const today = clock();
    const shifted = new Date(today - 3 * 60 * minute);
    const dayStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
    const weekStart = dayStart - ((shifted.getUTCDay() + 6) % 7) * 24 * 60 * minute + 3 * 60 * minute;
    const items = itemsFor(owner);
    const subjects = new Map();
    for (const item of items) {
      if (!subjects.has(item.subject)) subjects.set(item.subject, {
        name: item.subject, pending: 0, recovered: 0, confirmed: 0, blank: 0, weekly: 0
      });
      const group = subjects.get(item.subject);
      group[item.state]++;
      if (item.recovered >= weekStart) group.weekly++;
    }
    const groups = [...subjects.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const recommended = items.find(item => item.state === 'pending');
    const missionGroup = subjects.get(subjectGoal) || subjects.get(recommended?.subject) ||
      groups.find(group => group.weekly >= 5);
    const all = allSessions.all(owner).map(row => refresh(row, today)).map(row => {
      const state = clockView(decode(row.state), today);
      return { id: row.id, mode: state.mode, phase: state.phase, total: decode(row.items).length, started: row.started,
        finished: row.finished, recovered: row.outcome ? decode(row.outcome).recovered : 0, focusMs: state.focusMs };
    });
    return { subjects: groups, active: all.filter(row => row.finished === null), history: all.filter(row => row.finished !== null),
      confirmations: items.filter(item => ['scheduled', 'ready', 'open'].includes(item.confirmation?.status))
        .map(item => ({ ...item.confirmation, subject: item.subject })).sort((a, b) => a.startsAt - b.startsAt),
      banks: [...new Set(items.map(item => item.meta.exam))].sort(),
      topics: [...new Set(items.flatMap(item => [item.question.topic, ...(item.question.tags || [])].filter(Boolean)))].sort(),
      recommendation: recommended ? { subject: recommended.subject, pending: subjects.get(recommended.subject).pending } : null,
      mission: missionGroup ? { subject: missionGroup.name, target: 5, recovered: missionGroup.weekly } : null
    };
  }

  function selectItems(owner, input) {
    const requested = Array.isArray(input.ids) ? input.ids.filter(id => typeof id === 'string') : [];
    const pool = itemsFor(owner).filter(item =>
      (item.state === 'pending' || (input.includeRecovered === true && ['recovered', 'confirmed'].includes(item.state))) &&
      (!input.subject || item.subject === input.subject) &&
      (!input.bank || input.bank === item.meta.exam) &&
      (!input.topic || [item.question.topic, ...(item.question.tags || [])].includes(input.topic)));
    const selected = input.selection === 'manual' ? pool.filter(item => requested.includes(item.id)) :
      input.selection === 'five' ? pool.slice(0, 5) : pool;
    if (!selected.length) fail(400, 'Selecione pelo menos uma questão disponível para revisão.');
    return selected;
  }

  function start(owner, input) {
    const plan = reviewPlan(input);
    const items = selectItems(owner, input);
    const id = randomUUID();
    const now = clock();
    const state = reviewClock(plan, now);
    db.prepare(`INSERT INTO revision_sessions (id,owner,started,state,items,current) VALUES (?,?,?,?,?,?)`)
      .run(id, owner, now, encode(state), encode(items), items[0].id);
    return sessionView(findSession.get(id, owner));
  }

  function save(row, input) {
    const state = decode(row.state);
    if (state.phase !== 'focus') fail(409, 'As respostas ficam pausadas. Retome o foco para editar.');
    if (row.version !== input.version) fail(409, 'A revisão foi alterada em outra aba. Atualize para continuar.');
    const items = decode(row.items);
    const entries = new Map(items.map(item => [item.id, item]));
    const answers = input.answers;
    const marked = input.marked;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers) ||
        !Object.entries(answers).every(([id, val]) => entries.has(id) && typeof val === 'string' &&
          val.length === 1 && (entries.get(id).meta.alternatives || 'ABCDE').includes(val)) ||
        !Array.isArray(marked) || !marked.every(id => entries.has(id)) || !entries.has(input.current)) {
      fail(400, 'Respostas da revisão inválidas.');
    }
    row.answers = encode(answers);
    row.marked = encode([...new Set(marked)]);
    row.current = input.current;
    updateInputs.run(row.answers, row.marked, row.current, ++row.version, row.id);
    return row;
  }

  function route({ method, path, owner, input, searchParams = new URLSearchParams() }) {
    return inTransaction(db, () => {
      sync(owner);
      if (path === '/api/revision' && method === 'GET') return summary(owner, searchParams.get('goalSubject'));
      if (path === '/api/revision/items' && method === 'GET') {
        const subject = searchParams.get('subject');
        const state = searchParams.get('state');
        const bank = searchParams.get('bank');
        const topic = searchParams.get('topic');
        return { entries: itemsFor(owner).filter(item =>
          (!subject || item.subject === subject) && (!state || item.state === state) &&
          (!bank || item.meta.exam === bank) &&
          (!topic || [item.question.topic, ...(item.question.tags || [])].includes(topic)))
          .map(item => notebookItem(item, !!subject)) };
      }
      const itemMatch = path.match(/^\/api\/revision\/items\/([\w-]+)$/);
      if (itemMatch && method === 'PATCH') {
        const entry = findEntry.get(itemMatch[1], owner);
        if (!entry) fail(404, 'Questão indisponível.');
        const edit = inputs(input);
        if (edit.note !== undefined) {
          if (typeof edit.note !== 'string' || edit.note.length > 5000) fail(400, 'A anotação aceita até 5.000 caracteres.');
          db.prepare('UPDATE revision_entries SET note=? WHERE id=?').run(edit.note, entry.id);
        }
        if (edit.add === true && entry.state === 'blank') {
          const at = clock();
          insertEvent.run(entry.id, entry.id, 'manual', 'add', null, at);
          db.prepare(`UPDATE revision_entries SET state='pending', first_pending=? WHERE id=?`).run(at, entry.id);
        }
        const item = itemsFor(owner).find(candidate => candidate.id === entry.id);
        if (!item) fail(404, 'Questão indisponível.');
        return notebookItem(item, true);
      }
      const confirmationMatch = path.match(/^\/api\/revision\/confirmations\/([\w-]+)(?:\/(schedule|open|answer))?$/);
      if (confirmationMatch && ((method === 'GET' && !confirmationMatch[2]) || (method === 'POST' && confirmationMatch[2]))) {
        const entry = findEntry.get(confirmationMatch[1], owner);
        if (!entry) fail(404, 'Questão indisponível.');
        return confirmations.act(entry, confirmationMatch[2], method === 'POST' ? inputs(input) : undefined);
      }
      if (path === '/api/revision/sessions' && method === 'POST') return start(owner, inputs(input));
      const match = path.match(/^\/api\/revision\/sessions\/([\w-]+)(?:\/(action))?$/);
      if (!match) fail(404, 'Página de revisão indisponível.');
      let row = findSession.get(match[1], owner);
      if (!row) fail(404, 'Revisão indisponível.');
      const now = clock();
      row = refresh(row, now);
      if (method === 'GET' && !match[2]) return sessionView(row);
      if (method === 'PATCH' && !match[2]) return sessionView(row.finished !== null ? row : save(row, inputs(input)));
      if (method === 'POST' && match[2]) {
        if (row.finished !== null) return sessionView(row);
        const request = inputs(input);
        const state = decode(row.state);
        if (request.version !== row.version && !['next', 'finish'].includes(request.action)) {
          fail(409, 'A revisão foi alterada em outra aba. Atualize para continuar.');
        }
        changePhase(state, request.action, now);
        if (state.finished !== null) return sessionView(finish(row, state));
        row.state = encode(state);
        updateClock.run(row.state, ++row.version, row.id);
        return sessionView(row);
      }
      fail(404, 'Página de revisão indisponível.');
    });
  }

  return { route, recordAttempt, sync, sweep };
}
