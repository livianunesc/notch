import { createHash, randomUUID } from 'node:crypto';

const MINUTE = 60_000;
const DAY = 86_400_000;
const DEFAULT_ZONE = 'America/Sao_Paulo';
const KINDS = new Set(['exam', 'short', 'review', 'task', 'room']);
const LEADS = new Set([0, 5, 10, 15, 30, 60, 120, 1440]);
const STUDY = new Set(['answer', 'exam-complete', 'revision-complete', 'group-revision-complete', 'new-question-confirmed']);
const AWARDS = {
  'exam-complete': { title: 'Primeira missão completa', description: 'Entregou o primeiro simulado cronometrado com atividade registrada.' },
  'group-revision-complete': { title: 'Tripulação em revisão', description: 'Concluiu a primeira revisão em grupo.' },
  'new-question-confirmed': { title: 'Navegação confirmada', description: 'Confirmou um acerto em uma questão nova.' }
};
const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com',
  'push.services.mozilla.com', 'web.push.apple.com', 'wns2-par02p.notify.windows.com',
  'wns2-db3p.notify.windows.com']);
const zonePattern = /^[a-zA-Z0-9_+-]+(?:\/[a-zA-Z0-9_+-]+)*$/;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function validTimeZone(zone) {
  if (typeof zone !== 'string' || zone.length > 64 || !zonePattern.test(zone)) return false;
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
}

const zoneFormats = new Map();
function localParts(time, zone) {
  if (!zoneFormats.has(zone)) {
    zoneFormats.set(zone, new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }));
  }
  return zoneFormats.get(zone).format(time).replace(' ', 'T');
}

export function localDate(time, zone) {
  return localParts(time, zone).slice(0, 10);
}

export function zonedTimestamp(value, zone) {
  if (typeof value !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])-([012]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    fail(400, 'Informe data e horário válidos.');
  }
  const utc = Date.parse(value + ':00Z');
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 16) !== value) fail(400, 'Informe uma data válida.');
  const candidates = [-DAY, 0, DAY].map(delta => {
    const reference = utc + delta;
    return utc - (Date.parse(localParts(reference, zone) + ':00Z') - reference);
  }).filter(time => localParts(time, zone) === value);
  if (!candidates.length) fail(400, 'Este horário não ocorre nesse fuso. Escolha outro.');
  return Math.min(...candidates);
}

function precedingDay(day) {
  return new Date(Date.parse(day + 'T00:00:00Z') - DAY).toISOString().slice(0, 10);
}

export function summarizeDays(days, today) {
  const ordered = [...new Set(days)].filter(day => day <= today).sort();
  let longest = 0;
  let previous = null;
  let run = 0;
  for (const day of ordered) {
    run = precedingDay(day) === previous ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  const current = previous === today || previous === precedingDay(today) ? run : 0;
  return { activeDays: ordered.length, current, longest, todayActive: previous === today };
}

function bounded(text, limit) {
  return typeof text === 'string' ? text.trim().slice(0, limit) : '';
}

function internalLink(link) {
  return typeof link === 'string' && link.length <= 350 && /^#[\w/-]+(?:\?[^\s<>]*)?$/.test(link) ? link : '#agenda';
}

function eventView(row, timeZone) {
  return {
    id: row.id, title: row.title, type: row.type, startsAt: row.starts_at, duration: row.duration,
    localStart: localParts(row.starts_at, timeZone), timeZone: row.time_zone, day: localDate(row.starts_at, timeZone),
    status: row.status, lead: row.lead, href: row.href, external: row.source_key !== null
  };
}

function validPushSubscription(input) {
  try {
    const url = new URL(input?.endpoint);
    const validHost = pushHosts.has(url.hostname) || /^wns2-[a-z\d]+\.notify\.windows\.com$/.test(url.hostname) ||
      /^[a-z\d]+\.push\.apple\.com$/.test(url.hostname);
    const validKey = (key, size) => typeof key === 'string' && /^[\w-]+$/.test(key) &&
      key.length < 100 && Buffer.from(key, 'base64url').length === size;
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || !validHost || url.href.length > 2048 ||
        !validKey(input.keys?.p256dh, 65) || !validKey(input.keys?.auth, 16)) return null;
    return { endpoint: url.href, keys: { p256dh: input.keys.p256dh, auth: input.keys.auth } };
  } catch {
    return null;
  }
}

export function configuredPush(env = process.env) {
  const publicKey = env.NOTCH_PUSH_PUBLIC_KEY;
  const privateKey = env.NOTCH_PUSH_PRIVATE_KEY;
  const subject = env.NOTCH_PUSH_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;
  return {
    publicKey,
    async send(subscription, message, options) {
      const { default: push } = await import('web-push');
      return push.sendNotification(subscription, JSON.stringify(message), {
        ...options, timeout: 10_000, vapidDetails: { publicKey, privateKey, subject }
      });
    }
  };
}

export function createAgenda(db, { clock = Date.now, push = configuredPush() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notch_agenda_preferences (
      owner TEXT PRIMARY KEY, time_zone TEXT NOT NULL, lead INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notch_agenda_events (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, source_key TEXT, type TEXT NOT NULL, title TEXT NOT NULL,
      starts_at INTEGER NOT NULL, time_zone TEXT NOT NULL, duration INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', lead INTEGER NOT NULL, href TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1, UNIQUE(owner,source_key)
    );
    CREATE INDEX IF NOT EXISTS notch_agenda_owner ON notch_agenda_events(owner,starts_at);
    CREATE INDEX IF NOT EXISTS notch_agenda_reminders ON notch_agenda_events(status,starts_at);
    CREATE TABLE IF NOT EXISTS notch_notifications (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, dedup_key TEXT NOT NULL, type TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, href TEXT NOT NULL, created_at INTEGER NOT NULL,
      read_at INTEGER, canceled_at INTEGER, event_id TEXT REFERENCES notch_agenda_events(id),
      UNIQUE(owner,dedup_key)
    );
    CREATE INDEX IF NOT EXISTS notch_notifications_owner ON notch_notifications(owner,created_at);
    CREATE TABLE IF NOT EXISTS notch_push_subscriptions (
      endpoint TEXT PRIMARY KEY, owner TEXT NOT NULL, subscription TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notch_push_owner ON notch_push_subscriptions(owner);
    CREATE TABLE IF NOT EXISTS notch_push_outbox (
      id TEXT PRIMARY KEY, notice_id TEXT NOT NULL REFERENCES notch_notifications(id), endpoint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', UNIQUE(notice_id,endpoint)
    );
    CREATE TABLE IF NOT EXISTS notch_study_days (
      owner TEXT NOT NULL, local_day TEXT NOT NULL, recorded_at INTEGER NOT NULL, time_zone TEXT NOT NULL,
      PRIMARY KEY(owner,local_day)
    );
    CREATE TABLE IF NOT EXISTS notch_study_awards (
      owner TEXT NOT NULL, kind TEXT NOT NULL, awarded_at INTEGER NOT NULL, reference TEXT,
      PRIMARY KEY(owner,kind)
    );
  `);
  const preferenceRow = db.prepare('SELECT time_zone AS timeZone, lead FROM notch_agenda_preferences WHERE owner=?');
  const getEvent = db.prepare('SELECT * FROM notch_agenda_events WHERE id=? AND owner=?');
  const external = db.prepare('SELECT * FROM notch_agenda_events WHERE source_key=? AND owner=?');
  const insertNotification = db.prepare(`
    INSERT INTO notch_notifications (id,owner,dedup_key,type,title,body,href,created_at,event_id)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,dedup_key) DO NOTHING
  `);
  const queuePush = db.prepare(`
    INSERT INTO notch_push_outbox (id,notice_id,endpoint)
    SELECT lower(hex(randomblob(16))),?,endpoint FROM notch_push_subscriptions WHERE owner=?
    ON CONFLICT(notice_id,endpoint) DO NOTHING
  `);
  const invalidate = db.prepare('UPDATE notch_notifications SET canceled_at=? WHERE event_id=? AND canceled_at IS NULL');
  const createEvent = db.prepare(`
    INSERT INTO notch_agenda_events (id,owner,source_key,type,title,starts_at,time_zone,duration,lead,status,href)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);
  const updateEvent = db.prepare(`
    UPDATE notch_agenda_events SET type=?,title=?,starts_at=?,time_zone=?,duration=?,lead=?,status=?,href=?,version=version+1 WHERE id=?
  `);

  function preferences(owner) {
    return preferenceRow.get(owner) ?? { timeZone: DEFAULT_ZONE, lead: 30 };
  }

  function rememberZone(owner, zone) {
    if (validTimeZone(zone)) {
      db.prepare('INSERT OR IGNORE INTO notch_agenda_preferences VALUES (?,?,30)').run(owner, zone);
    }
  }

  function notify(owner, input) {
    const id = randomUUID();
    const key = bounded(input.key, 200);
    const title = bounded(input.title, 160);
    if (!key || !title) return null;
    const outcome = insertNotification.run(id, owner, key, bounded(input.type, 40) || 'general',
      title, bounded(input.body, 350), internalLink(input.href), clock(), input.eventId ?? null);
    if (outcome.changes && push) queuePush.run(id, owner);
    return outcome.changes ? id : null;
  }

  function createOrUpdate(owner, current, details, sourceKey = null) {
    const values = [details.type, details.title, details.startsAt, details.timeZone, details.duration,
      details.lead, details.status, details.href];
    if (current) {
      const old = [current.type, current.title, current.starts_at, current.time_zone, current.duration,
        current.lead, current.status, current.href];
      if (!old.every((value, index) => value === values[index])) {
        updateEvent.run(...values, current.id);
        invalidate.run(clock(), current.id);
      }
      return getEvent.get(current.id, owner);
    }
    const id = randomUUID();
    createEvent.run(id, owner, sourceKey, ...values);
    return getEvent.get(id, owner);
  }

  function putExternalEvent(owner, input) {
    const key = bounded(input.key, 200);
    const title = bounded(input.title, 120);
    if (!key || !title || !Number.isSafeInteger(input.startsAt) || !Number.isSafeInteger(input.duration) ||
        input.duration < 1 || input.duration > 720) throw new Error('Compromisso externo inválido.');
    const prefs = preferences(owner);
    const current = external.get(key, owner);
    const timeZone = validTimeZone(input.timeZone) ? input.timeZone : current?.time_zone ?? prefs.timeZone;
    return eventView(createOrUpdate(owner, current, {
      type: KINDS.has(input.type) ? input.type : 'room', title, startsAt: input.startsAt,
      timeZone, duration: input.duration, lead: current?.lead ?? prefs.lead,
      status: ['canceled', 'completed'].includes(input.status) ? input.status : 'pending', href: internalLink(input.href)
    }, key), prefs.timeZone);
  }

  function settleExternalEvent(owner, key, status) {
    const row = external.get(key, owner);
    if (row?.status === 'pending') {
      db.prepare('UPDATE notch_agenda_events SET status=?,version=version+1 WHERE id=?').run(status, row.id);
      invalidate.run(clock(), row.id);
    }
  }

  function readEvents(owner, month) {
    const { timeZone } = preferences(owner);
    const start = Date.parse(month + '-01T00:00:00Z');
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    return db.prepare('SELECT * FROM notch_agenda_events WHERE owner=? AND starts_at>=? AND starts_at<? ORDER BY starts_at,id')
      .all(owner, start - DAY, +end + DAY).map(row => eventView(row, timeZone))
      .filter(row => row.day.startsWith(month + '-'));
  }

  function savePersonal(owner, current, input) {
    const prefs = preferences(owner);
    const timeZone = input?.timeZone ?? prefs.timeZone;
    const duration = Number(input?.duration);
    const lead = Number(input?.lead ?? current?.lead ?? prefs.lead);
    const title = bounded(input?.title, 120);
    if (!title || !KINDS.has(input?.type) || input.type === 'room' || !LEADS.has(lead) ||
        !Number.isInteger(duration) || duration < 1 || duration > 720 || !validTimeZone(timeZone)) {
      fail(400, 'Confira o título, o tipo, a duração e o lembrete.');
    }
    const href = { exam: '#catalogo', short: '#banco', review: '#revisao', task: '#agenda' }[input.type];
    return eventView(createOrUpdate(owner, current, {
      type: input.type, title, startsAt: zonedTimestamp(input.localStart, timeZone), timeZone,
      duration, lead, status: 'pending', href
    }), prefs.timeZone);
  }

  function recordActivity(owner, { kind, at = clock(), ref } = {}) {
    if (!owner || !STUDY.has(kind) || !Number.isSafeInteger(at)) return false;
    const { timeZone } = preferences(owner);
    const day = localDate(at, timeZone);
    const result = db.prepare('INSERT OR IGNORE INTO notch_study_days VALUES (?,?,?,?)').run(owner, day, at, timeZone);
    const award = AWARDS[kind];
    if (award) {
      const inserted = db.prepare('INSERT OR IGNORE INTO notch_study_awards VALUES (?,?,?,?)')
        .run(owner, kind, at, bounded(ref, 140) || null);
      if (inserted.changes) {
        notify(owner, { key: 'achievement:' + kind, type: 'achievement', title: award.title, body: award.description, href: '#agenda' });
      }
    }
    return !!result.changes;
  }

  function migrateGuest(from, to) {
    if (from === to) return;
    for (const table of ['notch_agenda_preferences', 'notch_study_days', 'notch_study_awards', 'notch_notifications']) {
      db.prepare('UPDATE OR IGNORE ' + table + ' SET owner=? WHERE owner=?').run(to, from);
    }
    db.prepare('UPDATE OR IGNORE notch_agenda_events SET owner=? WHERE owner=?').run(to, from);
    db.prepare('UPDATE notch_push_subscriptions SET owner=? WHERE owner=?').run(to, from);
  }

  function reminders() {
    const now = clock();
    const due = db.prepare(`
      SELECT * FROM notch_agenda_events WHERE status='pending' AND lead>0
        AND starts_at>? AND starts_at-lead*60000<=?
    `).all(now, now);
    for (const row of due) {
      const formatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: preferences(row.owner).timeZone });
      notify(row.owner, {
        key: 'reminder:' + row.id + ':' + row.version,
        type: 'reminder', title: 'Lembrete de estudo', body: row.title + ' · ' + formatter.format(row.starts_at),
        href: row.href === '#agenda' ? '#agenda?dia=' + localDate(row.starts_at, preferences(row.owner).timeZone) : row.href,
        eventId: row.id
      });
    }
  }

  let running;
  async function deliver() {
    const pending = db.prepare(`
      SELECT o.id,o.endpoint,n.id AS notice,n.title,n.body,n.href,s.subscription
      FROM notch_push_outbox o
      JOIN notch_notifications n ON n.id=o.notice_id
      JOIN notch_push_subscriptions s ON s.endpoint=o.endpoint AND s.owner=n.owner
      LEFT JOIN notch_agenda_events e ON e.id=n.event_id
      WHERE o.status='pending' AND n.canceled_at IS NULL AND (e.id IS NULL OR e.status='pending' AND e.starts_at>?)
      ORDER BY n.created_at LIMIT 30
    `).all(clock());
    for (const row of pending) {
      const claimed = db.prepare(`
        UPDATE notch_push_outbox SET status='sending' WHERE id=? AND status='pending'
          AND EXISTS (SELECT 1 FROM notch_notifications n WHERE n.id=notice_id AND n.canceled_at IS NULL)
          AND EXISTS (SELECT 1 FROM notch_push_subscriptions WHERE endpoint=?)
      `).run(row.id, row.endpoint);
      if (!claimed.changes) continue;
      try {
        await push.send(JSON.parse(row.subscription), { id: row.notice, title: row.title, body: row.body, href: row.href },
          { TTL: 300, topic: createHash('sha256').update(row.notice).digest('base64url').slice(0, 24) });
        db.prepare("UPDATE notch_push_outbox SET status='sent' WHERE id=?").run(row.id);
      } catch (error) {
        db.prepare("UPDATE notch_push_outbox SET status='failed' WHERE id=?").run(row.id);
        if ([404, 410].includes(error?.statusCode)) {
          db.prepare('DELETE FROM notch_push_subscriptions WHERE endpoint=?').run(row.endpoint);
        }
      }
    }
  }

  function sweep() {
    reminders();
    if (push) {
      running ??= deliver().finally(() => { running = undefined; });
      return running;
    }
  }

  function listAwards(owner) {
    return db.prepare('SELECT kind, awarded_at FROM notch_study_awards WHERE owner=? ORDER BY awarded_at DESC').all(owner)
      .map(row => ({ kind: row.kind, at: row.awarded_at, ...AWARDS[row.kind] }));
  }

  function summary(owner) {
    const prefs = preferences(owner);
    const today = localDate(clock(), prefs.timeZone);
    const days = db.prepare('SELECT local_day FROM notch_study_days WHERE owner=? ORDER BY local_day').all(owner).map(row => row.local_day);
    const awards = listAwards(owner);
    const next = db.prepare(`
      SELECT * FROM notch_agenda_events WHERE owner=? AND status='pending' AND starts_at+duration*60000>? ORDER BY starts_at,id LIMIT 1
    `).get(owner, clock());
    return {
      preferences: prefs, today, streak: summarizeDays(days, today), days, awards,
      next: next ? eventView(next, prefs.timeZone) : null
    };
  }

  async function handle({ method, path, searchParams, owner, readJson, send }) {
    if (!/^\/api\/(agenda|notifications)(?:\/|$)/.test(path)) return false;
    if (method === 'GET') rememberZone(owner, searchParams?.get('tz'));
    if (method === 'GET' && path === '/api/agenda') {
      const data = summary(owner);
      const month = searchParams?.get('month') || data.today.slice(0, 7);
      if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail(400, 'Mês inválido.');
      send({ ...data, events: readEvents(owner, month), month });
    } else if (method === 'GET' && path === '/api/agenda/summary') {
      const { days, ...data } = summary(owner);
      send(data);
    } else if (method === 'PUT' && path === '/api/agenda/preferences') {
      const input = await readJson();
      if (!validTimeZone(input?.timeZone) || !LEADS.has(input?.lead)) fail(400, 'Confira o fuso e a antecedência.');
      db.prepare(`
        INSERT INTO notch_agenda_preferences VALUES (?,?,?)
        ON CONFLICT(owner) DO UPDATE SET time_zone=excluded.time_zone,lead=excluded.lead
      `).run(owner, input.timeZone, input.lead);
      send({ preferences: preferences(owner) });
    } else if (method === 'POST' && path === '/api/agenda') {
      send({ event: savePersonal(owner, null, await readJson()) });
    } else if (method === 'GET' && path === '/api/notifications') {
      reminders();
      const readLimit = 50;
      const rows = db.prepare(`
        SELECT id,type,title,body,href,created_at AS createdAt,read_at AS readAt
        FROM notch_notifications WHERE owner=? AND canceled_at IS NULL ORDER BY created_at DESC,rowid DESC LIMIT ?
      `).all(owner, readLimit);
      const unread = db.prepare(`
        SELECT count(*) AS n FROM notch_notifications WHERE owner=? AND read_at IS NULL AND canceled_at IS NULL
      `).get(owner).n;
      send({ notifications: rows, unread, pushKey: push?.publicKey || null });
    } else if (method === 'POST' && path === '/api/notifications/read') {
      const input = await readJson();
      if (input?.all === true) {
        db.prepare('UPDATE notch_notifications SET read_at=? WHERE owner=? AND read_at IS NULL').run(clock(), owner);
      } else if (typeof input?.id === 'string') {
        const result = db.prepare('UPDATE notch_notifications SET read_at=coalesce(read_at,?) WHERE owner=? AND id=? AND canceled_at IS NULL')
          .run(clock(), owner, input.id);
        if (!result.changes) fail(404, 'Aviso indisponível.');
      } else fail(400, 'Selecione um aviso.');
      send({ ok: true });
    } else if (path === '/api/notifications/push' && ['POST', 'DELETE'].includes(method)) {
      const input = await readJson();
      if (method === 'DELETE' && typeof input?.endpoint === 'string') {
        db.prepare('DELETE FROM notch_push_subscriptions WHERE owner=? AND endpoint=?').run(owner, input.endpoint);
      } else if (method === 'POST') {
        if (!push) fail(503, 'Avisos externos ainda não configurados.');
        const subscription = validPushSubscription(input);
        if (!subscription) fail(400, 'Inscrição de notificações incompatível.');
        db.prepare(`
          INSERT INTO notch_push_subscriptions VALUES (?,?,?)
          ON CONFLICT(endpoint) DO UPDATE SET owner=excluded.owner,subscription=excluded.subscription
        `).run(subscription.endpoint, owner, JSON.stringify(subscription));
      } else fail(400, 'Inscrição inválida.');
      send({ ok: true });
    } else {
      const match = path.match(/^\/api\/agenda\/([\da-f-]{36})$/);
      if (!match || !['PUT', 'PATCH'].includes(method)) fail(404, 'Recurso da agenda indisponível.');
      const input = await readJson();
      const current = getEvent.get(match[1], owner);
      if (!current) fail(404, 'Compromisso indisponível.');
      let updated;
      if (method === 'PUT') {
        if (current.source_key) fail(409, 'Altere este compromisso na sala ou na revisão.');
        updated = savePersonal(owner, current, input);
      } else {
        const lead = input?.lead ?? current.lead;
        const status = input?.status ?? current.status;
        if (!LEADS.has(lead) || !['pending', 'completed', 'canceled'].includes(status)) fail(400, 'Situação ou antecedência inválida.');
        if (current.source_key && status !== current.status) fail(409, 'Altere este compromisso na sala ou na revisão.');
        updated = eventView(createOrUpdate(owner, current, {
          type: current.type, title: current.title, startsAt: current.starts_at, timeZone: current.time_zone,
          duration: current.duration, lead, status, href: current.href
        }), preferences(owner).timeZone);
      }
      send({ event: updated });
    }
    return true;
  }

  async function close() { await running; }
  return { handle, recordActivity, putExternalEvent, notify, migrateGuest, sweep, summary, listAwards,
    cancelExternalEvent: (owner, key) => settleExternalEvent(owner, key, 'canceled'),
    completeExternalEvent: (owner, key) => settleExternalEvent(owner, key, 'completed'),
    timeZone: owner => preferences(owner).timeZone, rememberZone, close };
}
