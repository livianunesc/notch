import { randomUUID } from 'node:crypto';
import { isDiscursive, report } from './exam.js';

const encode = JSON.stringify;
const decode = JSON.parse;
const objective = row => !isDiscursive(row) && /^[A-Z]$/.test(row.key ?? '');
const subjectOf = row => row.subject || row.area || 'Conhecimentos gerais';
const eventKey = id => 'comunidade:' + id;
const roomHref = id => '#comunidade/sala/' + id;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function transaction(db, callback) {
  if (db.isTransaction) return callback();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function schedule(input, clock) {
  const { startsAt, timeZone } = input ?? {};
  if (!Number.isSafeInteger(startsAt) || startsAt <= clock() || startsAt > 8_640_000_000_000_000 ||
      typeof timeZone !== 'string' || timeZone.length > 80) {
    fail(400, 'Informe uma data futura e o fuso horário da sala.');
  }
  try { new Intl.DateTimeFormat('pt-BR', { timeZone }); }
  catch { fail(400, 'Fuso horário inválido.'); }
  return { startsAt, timeZone };
}

function titleFor(exam) {
  return [exam.meta.exam, exam.meta.year, exam.meta.phase,
    exam.meta.day ? 'Dia ' + exam.meta.day : ''].filter(Boolean).join(' · ');
}

export function createCommunity(db, {
  clock = Date.now, getExam, publicExam, attempts, social, agenda,
  shareableAnnotation = () => null
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS study_groups (
      id TEXT PRIMARY KEY, name TEXT NOT NULL,
      organizer TEXT NOT NULL REFERENCES auth_users(id), created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS study_group_members (
      group_id TEXT NOT NULL REFERENCES study_groups(id), owner TEXT NOT NULL REFERENCES auth_users(id),
      joined INTEGER NOT NULL, PRIMARY KEY (group_id,owner)
    );
    CREATE INDEX IF NOT EXISTS study_group_by_member ON study_group_members(owner,group_id);
    CREATE TABLE IF NOT EXISTS study_rooms (
      id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES study_groups(id),
      exam_id TEXT NOT NULL REFERENCES exams(id), exam_title TEXT NOT NULL,
      key_version TEXT NOT NULL, language TEXT NOT NULL, kind TEXT NOT NULL,
      subject TEXT, duration INTEGER NOT NULL, starts_at INTEGER NOT NULL, deadline INTEGER NOT NULL,
      time_zone TEXT NOT NULL, selection TEXT NOT NULL, cancelled INTEGER, released INTEGER
    );
    CREATE INDEX IF NOT EXISTS study_room_by_group ON study_rooms(group_id,starts_at);
    CREATE INDEX IF NOT EXISTS study_rooms_pending ON study_rooms(starts_at)
      WHERE released IS NULL AND cancelled IS NULL;
    CREATE TABLE IF NOT EXISTS study_room_invites (
      room_id TEXT NOT NULL REFERENCES study_rooms(id), owner TEXT NOT NULL REFERENCES auth_users(id),
      status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined')), ready INTEGER,
      PRIMARY KEY (room_id,owner)
    );
    CREATE INDEX IF NOT EXISTS study_room_by_invitee ON study_room_invites(owner,room_id);
    CREATE TABLE IF NOT EXISTS study_room_drawings (
      room_id TEXT NOT NULL REFERENCES study_rooms(id), owner TEXT NOT NULL REFERENCES auth_users(id),
      question TEXT NOT NULL, drawing TEXT NOT NULL, shared INTEGER NOT NULL,
      PRIMARY KEY (room_id,owner,question)
    );
  `);
  const groupsByMember = db.prepare(`SELECT g.* FROM study_groups g JOIN study_group_members m
    ON m.group_id=g.id WHERE m.owner=? ORDER BY g.created DESC, g.id`);
  const groupById = db.prepare('SELECT * FROM study_groups WHERE id=?');
  const groupMembers = db.prepare('SELECT owner,joined FROM study_group_members WHERE group_id=? ORDER BY joined,owner');
  const groupMember = db.prepare('SELECT 1 FROM study_group_members WHERE group_id=? AND owner=?');
  const addMember = db.prepare('INSERT OR IGNORE INTO study_group_members VALUES(?,?,?)');
  const roomById = db.prepare('SELECT * FROM study_rooms WHERE id=?');
  const roomInvites = db.prepare('SELECT owner,status,ready FROM study_room_invites WHERE room_id=? ORDER BY owner');
  const inviteByOwner = db.prepare('SELECT * FROM study_room_invites WHERE room_id=? AND owner=?');
  const setInvite = db.prepare(`UPDATE study_room_invites SET status=?
    WHERE room_id=? AND owner=? AND status='pending'`);
  const addInvite = db.prepare('INSERT INTO study_room_invites(room_id,owner,status) VALUES(?,?,?)');
  const groupRooms = db.prepare(`SELECT r.* FROM study_rooms r JOIN study_room_invites i
    ON i.room_id=r.id WHERE r.group_id=? AND i.owner=? ORDER BY r.starts_at DESC,r.id`);
  const pendingInvites = db.prepare(`SELECT r.* FROM study_rooms r JOIN study_room_invites i ON r.id=i.room_id
    WHERE i.owner=? AND i.status='pending' AND r.cancelled IS NULL AND r.starts_at>? ORDER BY r.starts_at`);
  const attemptRows = db.prepare('SELECT id,owner,finished,answers FROM attempts WHERE room_id=?');
  const userAttempt = db.prepare('SELECT id FROM attempts WHERE room_id=? AND owner=?');
  const pendingRooms = db.prepare(`SELECT * FROM study_rooms WHERE starts_at<=? AND released IS NULL AND cancelled IS NULL`);

  function display(owner) {
    return social.displayAccount(owner);
  }

  function getGroup(id, owner) {
    const group = groupById.get(id);
    if (!group || !groupMember.get(id, owner)) fail(404, 'Grupo indisponível.');
    return group;
  }

  function getRoom(id, owner) {
    const room = roomById.get(id);
    const invite = inviteByOwner.get(id, owner);
    if (!room || !invite) fail(404, 'Sala indisponível.');
    const group = groupById.get(room.group_id);
    if (invite.status === 'pending' && social.isBlocked(owner, group.organizer)) fail(404, 'Sala indisponível.');
    return { room, invite, group };
  }

  function canRelease(room, now = clock()) {
    if (room.cancelled !== null || now < room.starts_at) return false;
    if (room.released !== null || now >= room.deadline) return true;
    const deliveries = new Map(attemptRows.all(room.id).map(row => [row.owner, row.finished]));
    const participants = roomInvites.all(room.id).filter(invite => invite.status === 'accepted');
    return participants.length > 0 && participants.every(invite => deliveries.get(invite.owner) != null);
  }

  function mayReveal(roomId) {
    if (!roomId) return true;
    const room = roomById.get(roomId);
    return !!room && canRelease(room);
  }

  function stage(room) {
    if (room.cancelled !== null) return 'cancelled';
    if (canRelease(room)) return 'released';
    return clock() < room.starts_at ? 'waiting' : 'active';
  }

  function summary(room, owner, invite = inviteByOwner.get(room.id, owner)) {
    const exam = getExam(room.exam_id, owner);
    const group = groupById.get(room.group_id);
    return {
      id: room.id, groupId: group.id, groupName: group.name, organizer: display(group.organizer),
      title: room.exam_title, exam: publicExam(exam, false), keyVersion: room.key_version,
      startsAt: room.starts_at, deadline: room.deadline, timeZone: room.time_zone,
      duration: room.duration, kind: room.kind, subject: room.subject,
      count: decode(room.selection).length, state: stage(room), language: room.language,
      status: invite?.status, canManage: group.organizer === owner, now: clock()
    };
  }

  function addEvent(room, owner) {
    agenda?.putExternalEvent(owner, {
      key: eventKey(room.id), title: room.exam_title, startsAt: room.starts_at,
      duration: room.duration, href: roomHref(room.id), timeZone: room.time_zone
    });
  }

  function notify(room, owner, type, suffix, title, body) {
    agenda?.notify(owner, { key: eventKey(room.id) + ':' + suffix, type, title, body, href: roomHref(room.id) });
  }

  function release(room) {
    if (room.released !== null || !canRelease(room)) return;
    transaction(db, () => {
      const changed = db.prepare('UPDATE study_rooms SET released=? WHERE id=? AND released IS NULL AND cancelled IS NULL')
        .run(clock(), room.id).changes;
      if (!changed) return;
      for (const invite of roomInvites.all(room.id)) if (invite.status === 'accepted') {
        notify(room, invite.owner, 'result', 'report', 'Resultado da sala liberado', room.exam_title);
      }
    });
  }

  function sweep() {
    for (const room of pendingRooms.all(clock())) release(room);
  }

  function friendChoices(owner) {
    return social.listFriends(owner).map(({ handle, label }) => ({ handle, label }));
  }

  function createGroup(owner, input) {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || name.length > 80) fail(400, 'Digite um nome de 2 a 80 caracteres.');
    const id = randomUUID();
    transaction(db, () => {
      const now = clock();
      db.prepare('INSERT INTO study_groups VALUES(?,?,?,?)').run(id, name, owner, now);
      addMember.run(id, owner, now);
    });
    return { id, name };
  }

  function catalogExam(id, owner) {
    const exam = getExam(id, owner);
    if (exam.owner !== '@official' || exam.status !== 'published') {
      fail(400, 'Escolha uma prova oficial publicada para convidar o grupo.');
    }
    return exam;
  }

  function inviteAccounts(input, owner) {
    if (!Array.isArray(input) || input.some(handle => typeof handle !== 'string' || handle.length > 60)) {
      fail(400, 'Selecione amigos para convidar.');
    }
    return [...new Set(input)].map(handle => {
      const account = social.resolveHandle(handle);
      if (!account || !social.isFriend(owner, account) || social.isBlocked(owner, account)) {
        fail(409, 'Só é possível convidar amigos que podem receber convites.');
      }
      return account;
    });
  }

  function selectionFor(exam, input, language, kind) {
    const rows = decode(exam.questions).filter(row => !row.language || row.language === language);
    if (kind === 'full') return rows;
    const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
    const available = rows.filter(row => objective(row) && (!subject || subjectOf(row) === subject));
    if (input.questionIds !== undefined) {
      if (!Array.isArray(input.questionIds) || input.questionIds.length < 1 ||
          new Set(input.questionIds).size !== input.questionIds.length) fail(400, 'Seleção de questões inválida.');
      const wanted = new Set(input.questionIds);
      const selected = available.filter(row => wanted.has(row.id));
      if (selected.length !== wanted.size) fail(400, 'A seleção inclui questões fora do caderno ou do idioma.');
      return selected;
    }
    const count = Number(input.count);
    if (!Number.isInteger(count) || count < 1) fail(400, 'Escolha a quantidade de questões.');
    if (count > available.length) fail(400, 'O recorte escolhido tem ' + available.length + ' questões objetivas.');
    return available.slice(0, count);
  }

  function insertRoom(group, owner, exam, input, invitees, forcedSelection) {
    const { startsAt, timeZone } = schedule(input, clock);
    const kind = input.kind;
    if (!['full', 'short', 'review'].includes(kind)) fail(400, 'Escolha prova completa ou bloco curto.');
    const hasLanguage = exam.meta.institution === 'Inep' && exam.meta.day === 1;
    const language = hasLanguage ? input.language : '';
    if (hasLanguage && !['en', 'es'].includes(language)) fail(400, 'Escolha o idioma comum da sala.');
    const duration = kind === 'full' ? exam.meta.duration : Number(input.duration);
    if (!Number.isInteger(duration) || duration < 1 || duration > exam.meta.duration) {
      fail(400, 'A duração deve caber no tempo deste caderno.');
    }
    const deadline = startsAt + duration * 60_000;
    if (deadline > 8_640_000_000_000_000) fail(400, 'Prazo fora do intervalo permitido.');
    const selection = forcedSelection ?? selectionFor(exam, input, language, kind);
    if (!selection.length) fail(400, 'A sala precisa de questões.');
    const subject = kind !== 'full' && typeof input.subject === 'string' && input.subject.trim() || null;
    const title = (kind === 'review' ? 'Revisão em grupo · ' : kind === 'short' ? 'Bloco em grupo · ' : '') + titleFor(exam);
    const id = randomUUID();
    transaction(db, () => {
      db.prepare(`INSERT INTO study_rooms
        (id,group_id,exam_id,exam_title,key_version,language,kind,subject,duration,starts_at,deadline,time_zone,selection)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, group.id, exam.id, title,
        (forcedSelection ? input.keyVersion : null) ?? exam.meta.keyVersion ?? exam.meta.version,
        language, kind, subject, duration, startsAt, deadline, timeZone, encode(selection));
      addInvite.run(id, owner, 'accepted');
      const room = roomById.get(id);
      addEvent(room, owner);
      for (const invitee of invitees) {
        addInvite.run(id, invitee, 'pending');
        notify(room, invitee, 'invite', 'invite', 'Convite para estudar com ' + display(owner), title);
      }
    });
    return { id, href: roomHref(id) };
  }

  function respond(room, invite, group, owner, input) {
    if (!['accepted', 'declined'].includes(input?.status)) fail(400, 'Escolha aceitar ou recusar o convite.');
    const now = clock();
    if (room.cancelled !== null || now >= room.starts_at) fail(409, 'O prazo para responder ao convite terminou.');
    if (input.status === invite.status) return { id: room.id, status: invite.status };
    if (invite.status !== 'pending' || social.isBlocked(owner, group.organizer)) fail(409, 'Convite indisponível.');
    transaction(db, () => {
      if (!setInvite.run(input.status, room.id, owner).changes) fail(409, 'O convite já foi respondido.');
      if (input.status === 'accepted') {
        addMember.run(group.id, owner, now);
        addEvent(room, owner);
      }
    });
    return { id: room.id, status: input.status };
  }

  function reschedule(room, owner, group, input) {
    if (owner !== group.organizer) fail(403, 'Apenas o organizador pode reagendar a sala.');
    if (room.cancelled !== null || clock() >= room.starts_at) fail(409, 'A sala já foi iniciada ou cancelada.');
    const { startsAt, timeZone } = schedule(input, clock);
    const deadline = startsAt + room.duration * 60_000;
    if (deadline > 8_640_000_000_000_000) fail(400, 'Prazo fora do intervalo permitido.');
    if (startsAt === room.starts_at && timeZone === room.time_zone) return { id: room.id };
    transaction(db, () => {
      db.prepare('UPDATE study_rooms SET starts_at=?,deadline=?,time_zone=? WHERE id=?')
        .run(startsAt, deadline, timeZone, room.id);
      const updated = roomById.get(room.id);
      for (const invite of roomInvites.all(room.id)) {
        if (invite.status === 'accepted') addEvent(updated, invite.owner);
        if (invite.status !== 'declined' && invite.owner !== owner) {
          notify(updated, invite.owner, 'change', 'change:' + startsAt + ':' + timeZone, 'Sala reagendada', room.exam_title);
        }
      }
    });
    return { id: room.id };
  }

  function cancel(room, owner, group) {
    if (owner !== group.organizer) fail(403, 'Apenas o organizador pode cancelar a sala.');
    if (room.cancelled !== null) return { id: room.id };
    if (clock() >= room.starts_at) fail(409, 'A sala já foi iniciada.');
    transaction(db, () => {
      db.prepare('UPDATE study_rooms SET cancelled=? WHERE id=? AND cancelled IS NULL').run(clock(), room.id);
      for (const invite of roomInvites.all(room.id)) {
        if (invite.status === 'accepted') agenda?.cancelExternalEvent(invite.owner, eventKey(room.id));
        if (invite.status !== 'declined' && invite.owner !== owner) {
          notify(room, invite.owner, 'change', 'cancel', 'Sala cancelada', room.exam_title);
        }
      }
    });
    return { id: room.id };
  }

  function requireAccepted(invite) {
    if (invite.status !== 'accepted') fail(403, 'Aceite o convite para entrar na sala.');
  }

  function presence(room, status, owner) {
    const byOwner = new Map(attemptRows.all(room.id).map(row => [row.owner, row]));
    const open = status === 'active';
    return roomInvites.all(room.id).filter(invite => invite.status === 'accepted').map(invite => {
      const attempt = byOwner.get(invite.owner);
      return {
        label: display(invite.owner), mine: owner === invite.owner,
        status: attempt?.finished != null ? 'delivered' : status === 'released' ? (attempt ? 'delivered' : 'absent') :
          open && attempt ? 'taking' : invite.ready !== null ? 'ready' : 'waiting'
      };
    });
  }

  function collective(room, owner) {
    const rows = decode(room.selection);
    const delivered = attemptRows.all(room.id);
    const participants = roomInvites.all(room.id).filter(invite => invite.status === 'accepted');
    const subjects = new Map();
    const errors = new Map();
    const leaderboard = delivered.map(attempt => {
      const results = report(rows, decode(attempt.answers));
      const bySubject = new Map();
      for (const item of results.review) {
        if (!['correct', 'wrong', 'blank'].includes(item.result)) continue;
        const subject = subjectOf(item);
        if (!subjects.has(subject)) subjects.set(subject, { subject, correct: 0, total: 0 });
        if (!bySubject.has(subject)) bySubject.set(subject, { subject, correct: 0, total: 0 });
        for (const target of [subjects.get(subject), bySubject.get(subject)]) {
          target.total += 1;
          if (item.result === 'correct') target.correct += 1;
        }
        if (item.result === 'wrong') {
          if (!errors.has(item.id)) errors.set(item.id, { questionId: item.id, number: item.number, subject, count: 0 });
          errors.get(item.id).count += 1;
        }
      }
      return {
        label: display(attempt.owner), mine: owner === attempt.owner,
        correct: results.overall.correct, total: results.overall.total,
        ownSubjects: owner === attempt.owner ? [...bySubject.values()] : []
      };
    }).sort((a, b) => b.correct - a.correct || a.label.localeCompare(b.label, 'pt-BR'));
    let place = 0;
    const standings = leaderboard.map((item, index) => {
      if (index === 0 || item.correct !== leaderboard[index - 1].correct) place = index + 1;
      const { ownSubjects, ...publicRow } = item;
      return { ...publicRow, place: item.total ? place : null };
    });
    const present = new Set(delivered.map(attempt => attempt.owner));
    const mine = leaderboard.find(item => item.mine) ?? null;
    const drawings = db.prepare('SELECT owner,question,drawing,shared FROM study_room_drawings WHERE room_id=? ORDER BY shared DESC')
      .all(room.id).filter(row => row.owner === owner || !social.isBlocked(owner, row.owner)).map(row => ({
        label: display(row.owner), mine: row.owner === owner, questionId: row.question,
        number: rows.find(question => question.id === row.question)?.number,
        drawing: decode(row.drawing), sharedAt: row.shared
      }));
    return {
      standings, mine, absent: participants.filter(invite => !present.has(invite.owner)).map(invite => display(invite.owner)),
      subjects: [...subjects.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR')),
      errors: [...errors.values()].sort((a, b) => b.count - a.count || a.number - b.number),
      drawings, shareQuestions: mine ? rows.map(row => ({ id: row.id, number: row.number, subject: subjectOf(row) })) : []
    };
  }

  function roomView(room, invite, owner) {
    const value = summary(room, owner, invite);
    if (invite.status !== 'accepted') return value;
    if (value.state === 'released') release(room);
    return {
      ...value, presence: presence(room, value.state, owner), attemptId: userAttempt.get(room.id, owner)?.id ?? null,
      report: value.state === 'released' ? collective(room, owner) : null
    };
  }

  function share(room, owner, method, input) {
    if (!canRelease(room)) fail(409, 'Espere o encerramento da sala para compartilhar.');
    const attempt = userAttempt.get(room.id, owner);
    const question = decode(room.selection).find(row => row.id === input?.questionId);
    if (!attempt || !question) fail(404, 'Rascunho indisponível.');
    if (method === 'DELETE') {
      db.prepare('DELETE FROM study_room_drawings WHERE room_id=? AND owner=? AND question=?')
        .run(room.id, owner, question.id);
      return { shared: false };
    }
    const drawing = shareableAnnotation(attempt.id, owner, question.id);
    if (!drawing?.strokes?.length) fail(404, 'Esta questão ainda não tem um desenho salvo.');
    const safe = { paper: drawing.paper === 'grid' ? 'grid' : 'blank', strokes: drawing.strokes };
    db.prepare(`INSERT INTO study_room_drawings VALUES(?,?,?,?,?)
      ON CONFLICT(room_id,owner,question) DO UPDATE SET drawing=excluded.drawing,shared=excluded.shared`)
      .run(room.id, owner, question.id, encode(safe), clock());
    return { shared: true };
  }

  function review(room, owner, group, input) {
    if (owner !== group.organizer) fail(403, 'Apenas o organizador pode marcar outra sala para este grupo.');
    if (!canRelease(room)) fail(409, 'O relatório ainda está lacrado.');
    const subject = typeof input?.subject === 'string' ? input.subject.trim() : '';
    const missed = collective(room, owner).errors.filter(row => row.subject === subject).map(row => row.questionId);
    if (!missed.length) fail(400, 'Nenhum erro desse assunto nesta sala.');
    const selected = new Map(decode(room.selection).map(row => [row.id, row]));
    const questions = missed.slice(0, 5).map(id => selected.get(id)).sort((a, b) => a.number - b.number);
    const invitees = roomInvites.all(room.id).filter(invite => invite.owner !== owner && invite.status === 'accepted' &&
      social.isFriend(owner, invite.owner) && !social.isBlocked(owner, invite.owner)).map(invite => invite.owner);
    return insertRoom(group, owner, catalogExam(room.exam_id, owner), { ...input, kind: 'review',
      keyVersion: room.key_version, language: room.language, subject }, invitees, questions);
  }

  function start(room, invite, owner) {
    requireAccepted(invite);
    if (room.cancelled !== null) fail(409, 'Esta sala foi cancelada.');
    const existing = userAttempt.get(room.id, owner);
    if (existing) return { id: existing.id };
    if (clock() < room.starts_at) fail(409, 'Aguarde a abertura da sala.');
    if (canRelease(room)) fail(409, 'O prazo da sala terminou.');
    const selected = decode(room.selection);
    const attempt = attempts.startRoom(catalogExam(room.exam_id, owner), owner, {
      roomId: room.id, language: room.language, started: room.starts_at, deadline: room.deadline,
      questionIds: selected.map(row => row.id), questionSnapshot: selected, keyVersion: room.key_version,
      includeEssay: room.kind === 'full'
    });
    return { id: attempt.id };
  }

  async function route({ method, path, owner, account, body, searchParams }) {
    if (!account || owner !== account.id) fail(401, 'Entre na sua conta para estudar com amigos.');
    if (method === 'GET' && path === '/api/community') {
      const groups = groupsByMember.all(owner).map(group => ({ id: group.id, name: group.name,
        organizer: display(group.organizer), canManage: group.organizer === owner, count: groupMembers.all(group.id).length }));
      const invitations = pendingInvites.all(owner, clock()).filter(room =>
        !social.isBlocked(owner, groupById.get(room.group_id).organizer)).map(room => summary(room, owner));
      return { groups, invitations };
    }
    if (method === 'POST' && path === '/api/community/groups') return createGroup(owner, body);
    const groupRoute = path.match(/^\/api\/community\/groups\/([\da-f-]+)(\/rooms)?$/);
    if (groupRoute) {
      const group = getGroup(groupRoute[1], owner);
      if (!groupRoute[2] && method === 'GET') {
        return {
          id: group.id, name: group.name, organizer: display(group.organizer), canManage: owner === group.organizer,
          members: groupMembers.all(group.id).map(member => ({ label: display(member.owner), organizer: member.owner === group.organizer })),
          friends: owner === group.organizer ? friendChoices(owner) : [],
          rooms: groupRooms.all(group.id, owner).map(room => summary(room, owner))
        };
      }
      if (groupRoute[2] && method === 'POST') {
        if (owner !== group.organizer) fail(403, 'Apenas o organizador pode agendar uma sala.');
        if (!body || !['full', 'short'].includes(body.kind)) fail(400, 'Escolha o tipo de prova da sala.');
        return insertRoom(group, owner, catalogExam(body.examId, owner), body, inviteAccounts(body.invitees ?? [], owner));
      }
    }
    const examMatch = path.match(/^\/api\/community\/exams\/([\w-]+)\/options$/);
    if (method === 'GET' && examMatch) {
      const exam = catalogExam(examMatch[1], owner);
      const language = searchParams?.get('language') ?? '';
      const counts = new Map();
      for (const row of decode(exam.questions)) {
        if (!objective(row) || row.language && row.language !== language) continue;
        const subject = subjectOf(row);
        counts.set(subject, (counts.get(subject) ?? 0) + 1);
      }
      return { count: [...counts.values()].reduce((sum, value) => sum + value, 0),
        subjects: [...counts.entries()].map(([subject, count]) => ({ subject, count })) };
    }
    const roomRoute = path.match(/^\/api\/community\/rooms\/([\da-f-]+)(?:\/(respond|ready|start|review|drawings))?$/);
    if (roomRoute) {
      const { room, invite, group } = getRoom(roomRoute[1], owner);
      const action = roomRoute[2];
      if (!action && method === 'GET') return roomView(room, invite, owner);
      if (!action && method === 'PATCH') return reschedule(room, owner, group, body);
      if (!action && method === 'DELETE') return cancel(room, owner, group);
      if (action === 'respond' && method === 'POST') return respond(room, invite, group, owner, body);
      requireAccepted(invite);
      if (action === 'ready' && method === 'POST') {
        if (stage(room) !== 'waiting') fail(409, 'A sala de espera já encerrou.');
        db.prepare('UPDATE study_room_invites SET ready=COALESCE(ready,?) WHERE room_id=? AND owner=?')
          .run(clock(), room.id, owner);
        return { id: room.id };
      }
      if (action === 'start' && method === 'POST') return start(room, invite, owner);
      if (action === 'review' && method === 'POST') return review(room, owner, group, body);
      if (action === 'drawings' && ['POST', 'DELETE'].includes(method)) return share(room, owner, method, body);
    }
    fail(404, 'Página da comunidade indisponível.');
  }

  function completeCommitment(roomId, owner) {
    agenda?.completeExternalEvent(owner, eventKey(roomId));
    return roomById.get(roomId)?.kind;
  }

  return { route, mayReveal, sweep, completeCommitment };
}
