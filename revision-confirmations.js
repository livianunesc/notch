import { randomUUID } from 'node:crypto';
import { keyVersion, officialOwner } from './catalog.js';

const day = 86_400_000;
const hour = 3_600_000;
const fallbackZone = 'America/Sao_Paulo';
const answerPattern = /^[A-E]$/;
const decode = JSON.parse;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function localDay(at, zone) {
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: zone }).format(at);
}

function nextDay(at, zone) {
  const today = localDay(at, zone);
  let next = at + day;
  if (localDay(next, zone) === today) next += hour;
  return next;
}

const bookingKey = id => 'review-confirm:' + id;
const recoveryKey = entry => entry.recovery_origin || 'legacy:' + entry.recovered;
const href = entry => '#revisao/confirmar?item=' + encodeURIComponent(entry.id);
const eligible = entry => entry?.state === 'recovered' && entry.recovered !== null;

export function createRevisionConfirmations(db, { clock, findEquivalent, agenda, pilot }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS revision_confirmations (
      id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES revision_entries(id) ON DELETE CASCADE,
      recovery_origin TEXT NOT NULL, target_exam TEXT NOT NULL, target_question TEXT NOT NULL,
      editorial TEXT NOT NULL, scheduled_at INTEGER, opened_at INTEGER, answered_at INTEGER,
      mark TEXT, key_at_answer TEXT, version_at_answer TEXT, guess INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '', canceled_at INTEGER,
      UNIQUE(entry_id,recovery_origin), UNIQUE(entry_id,target_exam,target_question)
    );
    CREATE INDEX IF NOT EXISTS revision_confirmations_entry ON revision_confirmations(entry_id,scheduled_at);
  `);

  const exam = db.prepare('SELECT * FROM exams WHERE id=?');
  const byRecovery = db.prepare('SELECT * FROM revision_confirmations WHERE entry_id=? AND recovery_origin=?');
  const previous = db.prepare('SELECT target_exam,target_question FROM revision_confirmations WHERE entry_id=?');
  const insert = db.prepare(`INSERT INTO revision_confirmations
    (id,entry_id,recovery_origin,target_exam,target_question,editorial) VALUES(?,?,?,?,?,?)
    ON CONFLICT DO NOTHING`);
  const setBooking = db.prepare('UPDATE revision_confirmations SET scheduled_at=? WHERE id=? AND opened_at IS NULL');
  const open = db.prepare('UPDATE revision_confirmations SET opened_at=? WHERE id=? AND opened_at IS NULL');
  const answer = db.prepare(`UPDATE revision_confirmations SET answered_at=?,mark=?,key_at_answer=?,version_at_answer=?,
    guess=?,reason=? WHERE id=? AND answered_at IS NULL`);
  const cancel = db.prepare('UPDATE revision_confirmations SET canceled_at=? WHERE id=? AND canceled_at IS NULL');
  const scheduled = db.prepare(`SELECT * FROM revision_confirmations WHERE entry_id=?
    AND scheduled_at IS NOT NULL AND answered_at IS NULL AND canceled_at IS NULL`);
  const completed = db.prepare(`SELECT id,target_exam,target_question,editorial,scheduled_at,opened_at,answered_at,
    mark,key_at_answer,version_at_answer,guess,reason,canceled_at FROM revision_confirmations
    WHERE entry_id=? AND answered_at IS NOT NULL ORDER BY answered_at,id`);

  function objective(examId, questionId, owner) {
    const row = exam.get(examId);
    if (!row || (row.owner !== undefined && row.owner !== officialOwner && row.owner !== owner) ||
        (row.status !== undefined && row.status !== 'published')) return null;
    const meta = decode(row.meta);
    const questions = decode(row.questions);
    const question = questions.find(item => item.id === questionId);
    if (!question || question.type === 'discursive' || question.format === 'discursive' ||
        !answerPattern.test(question.key ?? '')) return null;
    return { examId, meta, question, version: keyVersion(questions, row.key_hash ?? '') };
  }

  function read(entry) {
    return eligible(entry) ? byRecovery.get(entry.id, recoveryKey(entry)) : null;
  }

  function findOrOffer(entry) {
    const recorded = read(entry);
    if (recorded || !eligible(entry) || !findEquivalent) return recorded;
    const exclude = previous.all(entry.id).map(row => ({ examId: row.target_exam, questionId: row.target_question }));
    const match = findEquivalent(entry.owner, { examId: entry.exam_id, questionId: entry.question_id, exclude });
    if (!match || !match.skillId || !match.skill || !match.reviewedAt ||
        (match.examId === entry.exam_id && match.questionId === entry.question_id) ||
        !objective(match.examId, match.questionId, entry.owner)) return null;
    const editorial = {
      skillId: match.skillId, skill: match.skill, reason: match.reason,
      source: match.source, reviewedAt: match.reviewedAt
    };
    insert.run(randomUUID(), entry.id, recoveryKey(entry), match.examId, match.questionId, JSON.stringify(editorial));
    return read(entry);
  }

  function stateFor(entry, record) {
    if (!record || !eligible(entry)) return 'unavailable';
    const target = objective(record.target_exam, record.target_question, entry.owner);
    if (!target || record.canceled_at !== null) return 'invalid';
    if (record.answered_at !== null) return record.mark === target.question.key ? 'confirmed' : 'incorrect';
    if (record.opened_at !== null) return 'open';
    if (record.scheduled_at === null) return 'offer';
    return clock() < record.scheduled_at ? 'scheduled' : 'ready';
  }

  function summarize(entry, record = read(entry)) {
    if (!record) return null;
    return { id: record.id, status: stateFor(entry, record), startsAt: record.scheduled_at, href: href(entry) };
  }

  function cancelStale(entry) {
    for (const record of scheduled.all(entry.id)) {
      if (record.recovery_origin !== recoveryKey(entry) || ['invalid', 'unavailable'].includes(stateFor(entry, record))) {
        cancel.run(clock(), record.id);
        agenda?.cancelExternalEvent(entry.owner, bookingKey(record.id));
      }
    }
  }

  function transferBookings(entryIds, old, owner) {
    if (!agenda) return;
    for (const id of entryIds) {
      for (const record of scheduled.all(id)) {
        agenda.cancelExternalEvent(old, bookingKey(record.id));
        const editorial = decode(record.editorial);
        agenda.putExternalEvent(owner, {
          key: bookingKey(record.id), title: 'Confirmar habilidade · ' + editorial.skill,
          startsAt: record.scheduled_at, duration: 15, href: '#revisao/confirmar?item=' + encodeURIComponent(id), type: 'review'
        });
      }
    }
  }

  function material(entry, record, reveal) {
    const target = objective(record.target_exam, record.target_question, entry.owner);
    if (!target) return null;
    const { key, solution, explanation, expected, expectedAnswer, expectedSource, officialAnswer, criteria, ...question } = target.question;
    return {
      id: record.id, question,
      exam: { id: target.examId, exam: target.meta.exam, institution: target.meta.institution, year: target.meta.year,
        day: target.meta.day, subject: question.subject || question.area || '',
        phase: target.meta.phase, alternatives: target.meta.alternatives || 'ABCDE',
        ...(reveal ? { keySource: target.meta.keySource || null } : {})
      },
      ...(reveal ? { key, version: target.version } : {})
    };
  }

  function response(entry, record) {
    const current = summarize(entry, record) ?? { status: 'unavailable' };
    const zone = agenda?.timeZone(entry.owner) || fallbackZone;
    const now = clock();
    const base = { ...current, subject: entry.subject, entry: entry.id, zone, now };
    if (!record) return base;
    const trail = completed.all(entry.id).map(prior => ({
      id: prior.id, at: prior.answered_at, examId: prior.target_exam, questionId: prior.target_question,
      mark: prior.mark, keyAtAnswer: prior.key_at_answer, versionAtAnswer: prior.version_at_answer,
      originalCorrect: prior.mark === prior.key_at_answer
    }));
    const answered = record.answered_at !== null;
    return {
      ...base, suggestedAt: nextDay(now, zone), editorial: decode(record.editorial), trail,
      item: answered || current.status === 'open' ? material(entry, record, answered) : null,
      ...(answered ? { mark: record.mark, keyAtAnswer: record.key_at_answer, versionAtAnswer: record.version_at_answer,
        guess: Boolean(record.guess), reason: record.reason } : {})
    };
  }

  function act(entry, action, input = {}) {
    const record = findOrOffer(entry);
    cancelStale(entry);
    const status = stateFor(entry, record);
    if (!action) return response(entry, read(entry));
    if (!record || status === 'invalid') fail(409, 'Esta questão equivalente não está disponível.');
    const now = clock();
    if (action === 'schedule') {
      if (!['offer', 'scheduled', 'ready'].includes(status)) fail(409, 'A confirmação já foi iniciada.');
      const zone = agenda?.timeZone(entry.owner) || fallbackZone;
      const startsAt = input.startsAt === undefined ? nextDay(now, zone) : input.startsAt;
      if (!Number.isSafeInteger(startsAt) || startsAt <= now || startsAt > now + 366 * day ||
          localDay(startsAt, zone) === localDay(now, zone)) {
        fail(400, 'Agende para outro dia, dentro do próximo ano.');
      }
      setBooking.run(startsAt, record.id);
      const editorial = decode(record.editorial);
      agenda?.putExternalEvent(entry.owner, { key: bookingKey(record.id), title: 'Confirmar habilidade · ' + editorial.skill,
        startsAt, duration: 15, href: href(entry), type: 'review' });
    } else if (action === 'open') {
      if (!['ready', 'open'].includes(status)) fail(409, 'Aguarde o horário agendado para abrir esta questão.');
      if (open.run(now, record.id).changes) {
        pilot?.record('new-question-opened', record.id, { at: now, guest: !entry.owner.startsWith('account:') });
      }
    } else if (action === 'answer' && record.answered_at === null) {
      if (status !== 'open') fail(409, 'Abra a questão agendada antes de responder.');
      const item = objective(record.target_exam, record.target_question, entry.owner);
      const { mark, reason = '', guess = false } = input;
      if (typeof mark !== 'string' || !answerPattern.test(mark) || !(item.meta.alternatives || 'ABCDE').includes(mark) ||
          typeof reason !== 'string' || reason.length > 1000 || typeof guess !== 'boolean') {
        fail(400, 'Marque uma alternativa e limite a observação a 1.000 caracteres.');
      }
      if (answer.run(now, mark, item.question.key, item.version, Number(guess), reason, record.id).changes) {
        agenda?.completeExternalEvent(entry.owner, bookingKey(record.id));
        if (mark === item.question.key) {
          pilot?.record('new-question-confirmed', record.id, { at: now, guest: !entry.owner.startsWith('account:') });
          agenda?.recordActivity(entry.owner, { kind: 'new-question-confirmed', at: now, ref: record.id });
        }
      }
    }
    return response(entry, read(entry));
  }

  return { act, summarize, cancelStale, transferBookings };
}
