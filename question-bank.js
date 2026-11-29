import { randomUUID } from 'node:crypto';
import { officialOwner } from './catalog.js';
import reviewedQuestions from './catalog/question-editorial.json' with { type: 'json' };

const routeRoot = '/api/question-bank';
const pageSize = 18;
const foreignSubjects = { en: 'Inglês', es: 'Espanhol' };
const difficultyLabels = new Set(['Fácil', 'Média', 'Difícil']);
const phases = new Set(['time', 'count']);
const states = new Set(['unseen', 'answered', 'correct', 'wrong', 'saved']);
const scopes = new Set(['official', 'personal']);
const dimensions = ['institution', 'year', 'subject', 'topic', 'difficulty'];
const questionRef = (examId, questionId) => JSON.stringify([examId, questionId]);
const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const compareText = (left, right) => left.localeCompare(right, 'pt-BR', { numeric: true });
const objective = row => /^[A-E]$/.test(row.key ?? '') && row.type !== 'discursive' && row.format !== 'discursive';
const editorial = new Map(reviewedQuestions.map(row => [questionRef(row.examId, row.questionId), row]));

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function editorialFor(examId, questionId) {
  return editorial.get(questionRef(examId, questionId)) ?? null;
}

function textValue(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function selector(input = {}) {
  const get = name => typeof input?.get === 'function' ? input.get(name) : input?.[name];
  const filters = Object.fromEntries(dimensions.map(name => [name, textValue(get(name), 90)]));
  if (!/^\d{4}$/.test(filters.year)) filters.year = '';
  if (!difficultyLabels.has(filters.difficulty)) filters.difficulty = '';
  return {
    ...filters,
    query: textValue(get('query'), 160),
    state: states.has(get('state')) ? get('state') : '',
    scope: scopes.has(get('scope')) ? get('scope') : '',
    language: get('language') === 'es' ? 'es' : 'en',
    workout: phases.has(get('workout')) ? get('workout') : 'time'
  };
}

function selectedSource(row) {
  return { examId: row?.examId, questionId: row?.questionId };
}

function planned(entries, workout) {
  let minutes = 0;
  const items = [];
  for (const row of entries) {
    if (items.length >= (workout === 'count' ? 5 : 15)) break;
    if (workout === 'time' && minutes + row.minutes > 15) continue;
    items.push(selectedSource(row));
    minutes += row.minutes;
  }
  return {
    count: items.length,
    estimatedMinutes: Math.ceil(minutes),
    durationMinutes: workout === 'time' ? 15 : Math.max(1, Math.ceil(minutes)),
    mode: workout === 'time' ? 'timed' : 'free',
    selection: items
  };
}

function showQuestion(row, answer, saved) {
  const { examId, questionId, number, language, institution, exam, title, year, phase, day, version, keyVersion,
    subject, topic, reviewed, statement, page, hasBooklet, optionsStructured, official } = row;
  return {
    examId, questionId, number, language, institution, exam, title, year, phase, day, version, keyVersion,
    subject, topic, reviewed, statement, page, hasBooklet, optionsStructured, official,
    answered: Boolean(answer),
    result: answer?.result ?? null,
    saved
  };
}

export function createQuestionBank(db, { clock = Date.now, launchShort, mayReveal = () => false } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_bank_favorites (
      owner TEXT NOT NULL, exam_id TEXT NOT NULL, question_id TEXT NOT NULL,
      saved_at INTEGER NOT NULL, PRIMARY KEY(owner, exam_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS question_bank_filters (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, filters TEXT NOT NULL,
      updated_at INTEGER NOT NULL, UNIQUE(owner, name)
    );
    CREATE TABLE IF NOT EXISTS question_editorial_suggestions (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, exam_id TEXT NOT NULL, question_id TEXT NOT NULL,
      reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', submitted_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS question_bank_filters_owner ON question_bank_filters(owner,updated_at);
    CREATE INDEX IF NOT EXISTS question_editorial_suggestions_status ON question_editorial_suggestions(status,submitted_at);
  `);
  const accessible = db.prepare(`SELECT id, owner, meta, questions, length(booklet)>0 has_booklet FROM exams
    WHERE status='published' AND owner IN (?,?) ORDER BY id`);
  const answersForOwner = db.prepare(`SELECT a.answers, a.finished, a.room_id, e.id exam_id, e.questions, e.meta FROM attempts a
    JOIN exams e ON e.id=a.exam_id WHERE a.owner=? AND a.finished IS NOT NULL AND a.answers<>'{}'
    AND e.owner IN (?,?) ORDER BY a.finished DESC, a.rowid DESC`);
  const favoritesForOwner = db.prepare(`SELECT exam_id,question_id FROM question_bank_favorites WHERE owner=?`);
  const addFavorite = db.prepare(`INSERT OR IGNORE INTO question_bank_favorites VALUES(?,?,?,?)`);
  const removeFavorite = db.prepare(`DELETE FROM question_bank_favorites WHERE owner=? AND exam_id=? AND question_id=?`);
  const savedFiltersForOwner = db.prepare(`SELECT id,name,filters,updated_at FROM question_bank_filters
    WHERE owner=? ORDER BY updated_at DESC,name`);
  const saveFilter = db.prepare(`INSERT INTO question_bank_filters VALUES(?,?,?,?,?)
    ON CONFLICT(owner,name) DO UPDATE SET filters=excluded.filters,updated_at=excluded.updated_at`);
  const deleteFilter = db.prepare(`DELETE FROM question_bank_filters WHERE id=? AND owner=?`);
  const addSuggestion = db.prepare(`INSERT INTO question_editorial_suggestions (id,owner,exam_id,question_id,reason,submitted_at)
    VALUES(?,?,?,?,?,?)`);

  function sourceRows(owner) {
    const entries = [];
    const publicExams = [];
    for (const exam of accessible.all(officialOwner, owner)) {
      const meta = JSON.parse(exam.meta);
      if (meta.studyKind === 'short') continue;
      const official = exam.owner === officialOwner;
      const rows = JSON.parse(exam.questions);
      if (official) publicExams.push({ id: exam.id, meta, rows });
      for (const row of rows.filter(objective)) {
        const reviewed = editorialFor(exam.id, row.id);
        const questionId = row.id;
        const subject = reviewed?.subject || row.subject || foreignSubjects[row.language] || row.area || 'Conhecimentos gerais';
        const topic = reviewed?.topic || row.topic || '';
        const text = row.text || '';
        const statement = text.replace(/\s+/g, ' ').trim();
        entries.push({
          ref: questionRef(exam.id, questionId), examId: exam.id, questionId, number: row.number,
          language: row.language, subject, topic, reviewed, official,
          institution: meta.institution, exam: meta.exam, title: meta.title, year: meta.year,
          phase: meta.phase, day: meta.day, version: meta.version, keyVersion: meta.keyVersion,
          page: row.page, hasBooklet: !!exam.has_booklet, optionsStructured: Boolean(row.options),
          statement: statement.length > 300 ? statement.slice(0, 298).trimEnd() + '…' : statement,
          search: normalize([text, reviewed?.skill, subject, topic].filter(Boolean).join(' ')).replace(/-\s+/g, ''),
          difficulty: reviewed?.difficulty || '', minutes: Math.max(.5, meta.duration / Math.max(1, meta.count)),
          key: row.key
        });
      }
    }
    entries.sort((a, b) => b.year - a.year || compareText(a.exam, b.exam) || a.day - b.day ||
      a.number - b.number || compareText(a.examId, b.examId) || compareText(a.questionId, b.questionId));
    return { entries, publicExams };
  }

  function answered(owner, entries) {
    const results = new Map();
    const current = new Map(entries.map(row => [row.ref, row.key]));
    for (const attempt of answersForOwner.all(owner, owner, officialOwner)) {
      if (attempt.room_id && !mayReveal(attempt.room_id)) continue;
      const source = JSON.parse(attempt.meta).studyKind === 'short';
      const byId = source ? new Map(JSON.parse(attempt.questions).map(row => [row.id, row.source])) : null;
      for (const [questionId, answer] of Object.entries(JSON.parse(attempt.answers))) {
        if (!/^[A-E]$/.test(answer)) continue;
        const original = byId?.get(questionId);
        const ref = source && original
          ? questionRef(original.examId, original.questionId) : questionRef(attempt.exam_id, questionId);
        if (!results.has(ref) && current.has(ref)) {
          results.set(ref, { result: current.get(ref) === answer ? 'correct' : 'wrong', finished: attempt.finished });
        }
      }
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='revision_events'").get()) {
      const revisions = db.prepare(`SELECT e.exam_id, e.question_id, r.at, r.answer FROM revision_entries e
        JOIN revision_events r ON r.entry_id=e.id WHERE e.owner=? AND r.kind='review' AND r.answer IS NOT NULL
        ORDER BY r.at DESC`);
      for (const review of revisions.all(owner)) {
        const ref = questionRef(review.exam_id, review.question_id);
        if (current.has(ref) && (results.get(ref)?.finished ?? -Infinity) < review.at) {
          results.set(ref, { result: current.get(ref) === review.answer ? 'correct' : 'wrong', finished: review.at });
        }
      }
    }
    return results;
  }

  function coverage(entries, exams) {
    const rows = entries.filter(row => row.official);
    const latest = new Map();
    for (const exam of exams) {
      const prior = latest.get(exam.meta.institution);
      if (!prior || prior.meta.year < exam.meta.year ||
          (prior.meta.year === exam.meta.year && prior.meta.consulted < exam.meta.consulted)) latest.set(exam.meta.institution, exam);
    }
    return {
      sessions: exams.length,
      total: exams.reduce((sum, exam) => sum + exam.rows.length, 0),
      objective: rows.length,
      structured: rows.filter(row => row.optionsStructured).length,
      reviewed: rows.filter(row => row.reviewed?.status === 'reviewed').length,
      pending: rows.filter(row => row.reviewed?.status !== 'reviewed').length,
      noSearchableText: rows.filter(row => !row.statement).length,
      discipline: rows.filter(row => !['Conhecimentos gerais', 'Linguagens', 'Ciências Humanas', 'Ciências da Natureza'].includes(row.subject)).length,
      byBoard: [...latest.values()].map(({ meta }) => ({
        institution: meta.institution, exam: meta.exam, year: meta.year, consulted: meta.consulted,
        source: meta.bookletSource
      })).sort((a, b) => compareText(a.exam, b.exam))
    };
  }

  function load(owner, filters) {
    const { entries, publicExams } = sourceRows(owner);
    const results = answered(owner, entries);
    const favorites = new Set(favoritesForOwner.all(owner).map(row => questionRef(row.exam_id, row.question_id)));
    const words = normalize(filters.query).split(/\s+/).filter(Boolean);
    const reusable = entries.filter(row => {
      const status = results.get(row.ref);
      return (!row.language || row.language === filters.language) &&
        (!filters.scope || (filters.scope === 'official') === row.official) &&
        (!filters.state || (filters.state === 'unseen' && !status) ||
          (filters.state === 'answered' && Boolean(status)) ||
          (filters.state === 'saved' && favorites.has(row.ref)) || status?.result === filters.state) &&
        words.every(word => row.search.includes(word));
    });
    const valueFor = (row, field) => String(row[field] ?? '');
    const matching = (row, omitted) => dimensions.every(field => field === omitted ||
      !filters[field] || filters[field] === valueFor(row, field));
    return {
      rows: reusable.filter(row => matching(row)),
      facets: Object.fromEntries(dimensions.map(field => [
        field, [...new Set(reusable.filter(row => matching(row, field)).map(row => valueFor(row, field)).filter(Boolean))]
          .sort(field === 'year' ? (a, b) => Number(b) - Number(a) : compareText)
      ])),
      results, favorites, coverage: coverage(entries, publicExams)
    };
  }

  function serializedSaved(owner) {
    return savedFiltersForOwner.all(owner).map(row => ({
      id: row.id, name: row.name, filters: JSON.parse(row.filters), updated: row.updated_at
    }));
  }

  function findEquivalent(owner, { examId, questionId, exclude = [] } = {}) {
    const original = editorialFor(examId, questionId);
    if (!original?.skillId || original.status !== 'reviewed') return null;
    const reference = questionRef(examId, questionId);
    const ignored = new Set(exclude.map(row => questionRef(row.examId, row.questionId)));
    const { entries } = sourceRows(owner);
    const results = answered(owner, entries);
    const equivalent = entries.find(row => row.ref !== reference && !ignored.has(row.ref) && !results.has(row.ref) &&
      row.reviewed?.status === 'reviewed' && row.reviewed.skillId === original.skillId);
    if (!equivalent) return null;
    const { skillId, skill, reason, source, reviewedAt } = equivalent.reviewed;
    return { ...selectedSource(equivalent), skillId, skill, reason, source, reviewedAt };
  }

  function transferGuest(owner, guest) {
    for (const table of ['question_bank_favorites', 'question_bank_filters', 'question_editorial_suggestions']) {
      db.prepare(`UPDATE ${table} SET owner=? WHERE owner=?`).run(owner, guest);
    }
  }

  function requireEntry(owner, input) {
    const { examId, questionId } = input ?? {};
    const ref = questionRef(examId, questionId);
    const row = sourceRows(owner).entries.find(candidate => candidate.ref === ref);
    if (!row) fail(404, 'Questão indisponível.');
    return row;
  }

  async function route({ method, path, owner, input, searchParams }) {
    if (method === 'GET' && path === routeRoot) {
      const filters = selector(searchParams);
      const { rows, facets, results, favorites, coverage: dataCoverage } = load(owner, filters);
      const total = rows.length;
      const pageCount = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(pageCount, Math.max(1, Number.parseInt(searchParams?.get('page'), 10) || 1));
      return {
        filters, total, page, pageCount, facets, coverage: dataCoverage, savedFilters: serializedSaved(owner),
        preview: planned(rows, filters.workout),
        rows: rows.slice((page - 1) * pageSize, page * pageSize)
          .map(row => showQuestion(row, results.get(row.ref), favorites.has(row.ref)))
      };
    }
    if (method === 'POST' && path === routeRoot + '/favorites') {
      const { examId, questionId } = requireEntry(owner, input);
      if (typeof input.saved !== 'boolean') fail(400, 'Informe se deseja guardar a questão.');
      if (input.saved) addFavorite.run(owner, examId, questionId, clock());
      else removeFavorite.run(owner, examId, questionId);
      return { saved: input.saved };
    }
    if (method === 'POST' && path === routeRoot + '/filters') {
      const name = textValue(input?.name, 70);
      if (!name) fail(400, 'Dê um nome ao filtro.');
      saveFilter.run(randomUUID(), owner, name, JSON.stringify(selector(input.filters)), clock());
      return { savedFilters: serializedSaved(owner) };
    }
    if (method === 'DELETE' && path.startsWith(routeRoot + '/filters/')) {
      if (!deleteFilter.run(path.slice((routeRoot + '/filters/').length), owner).changes) fail(404, 'Filtro indisponível.');
      return { savedFilters: serializedSaved(owner) };
    }
    if (method === 'POST' && path === routeRoot + '/suggestions') {
      const { examId, questionId } = requireEntry(owner, input);
      const reason = textValue(input.reason, 1200);
      if (!reason) fail(400, 'Descreva qual classificação deve ser revista.');
      addSuggestion.run(randomUUID(), owner, examId, questionId, reason, clock());
      return { saved: true };
    }
    if (method === 'POST' && path === routeRoot + '/start') {
      const filters = selector(input?.filters);
      const preview = planned(load(owner, filters).rows, filters.workout);
      if (!preview.count) fail(400, 'Amplie os filtros para encontrar questões para este treino.');
      if (!Array.isArray(input?.selection) || JSON.stringify(input.selection.map(selectedSource)) !== JSON.stringify(preview.selection)) {
        fail(409, 'A seleção mudou. Confira a quantidade disponível e tente novamente.');
      }
      if (!launchShort) fail(503, 'O treino curto está indisponível agora.');
      return launchShort(owner, {
        durationMinutes: preview.durationMinutes, mode: preview.mode, selection: preview.selection
      });
    }
    fail(404, 'Caminho indisponível no banco de questões.');
  }

  return { route, findEquivalent, transferGuest };
}
