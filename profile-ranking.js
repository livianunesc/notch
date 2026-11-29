import { createHash, timingSafeEqual } from 'node:crypto';
import { officialOwner } from './catalog.js';
import { institutions } from './exam.js';
import { mediaLimits, sanitizeProfileImage } from './profile-media.js';

const avatars = new Set(['estrela', 'livro', 'raio', 'planeta']);
const modes = new Set(['timed', 'free']);
const recordMetrics = new Set(['percent', 'correct', 'time']);
const defaultVisibility = { bio: false, goal: false, institutions: false, records: false, avatar: false, banner: false, awards: false, discoverable: true };
const removableFields = new Set(['nickname', 'bio', 'goal', 'records', 'avatar', 'banner']);
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const encode = JSON.stringify;
const decode = JSON.parse;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function handleFor(owner) {
  return 'estudante-' + createHash('sha256').update(owner).digest('hex').slice(0, 16);
}

function clearText(value, max, label) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value) || [...value.trim()].length > max) {
    fail(400, label + ' deve ter até ' + max + ' caracteres.');
  }
  return value.trim();
}

function integer(value, min, max, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) fail(400, label + ' inválido.');
  return number;
}

function examInfo(id, meta, official = true) {
  const publicFields = ['institution', 'exam', 'year', 'phase', 'day', 'format', 'duration', 'studyKind'];
  if (official) publicFields.push('edition', 'version');
  const details = Object.fromEntries(publicFields.filter(name => meta[name] !== undefined).map(name => [name, meta[name]]));
  if (!official) details.phase = 'Prova própria';
  return {
    id: official ? id : null,
    meta: details
  };
}

const normalize = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');
const normalizeArea = value => normalize(value).normalize('NFD').replace(/\p{M}/gu, '');

function publicContentHash(profile, field, entry) {
  const content = Object.hasOwn(mediaLimits, field) ? entry[field + '_hash'] ?? '' :
    field === 'goal' ? [normalize(profile.goalNote), profile.goal] :
    field === 'records' ? profile.pins.map(({ metric, attemptId }) => encode([metric, attemptId])).sort() :
      normalize(profile[field]);
  return createHash('sha256').update(encode(content)).digest('hex');
}

function removedFields(entry, profile) {
  return new Set(decode(entry.removals).filter(([field, hash]) => hash === publicContentHash(profile, field, entry)).map(([field]) => field));
}

function profileImage(entry, kind) {
  const hash = entry[kind + '_hash'];
  return hash ? '/api/profile/media/' + handleFor(entry.id) + '/' + kind + '?v=' + hash.slice(0, 16) : null;
}

function canonicalSession(exam) {
  if (exam.meta.comparisonId) return 'room:' + exam.meta.comparisonId;
  if (exam.owner !== officialOwner) return 'private:' + exam.id;
  const meta = exam.meta;
  return meta.canonicalId || [meta.institution, meta.year, meta.edition, meta.phase, meta.day].map(normalize).join(' / ');
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function sum(left, right) {
  const common = gcd(left.denominator, right.denominator);
  const numerator = left.numerator * (right.denominator / common) + right.numerator * (left.denominator / common);
  const denominator = left.denominator * (right.denominator / common);
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function orderPoints(left, right) {
  const delta = left.numerator * right.denominator - right.numerator * left.denominator;
  return delta > 0 ? -1 : delta < 0 ? 1 : 0;
}

const zero = { numerator: 0n, denominator: 1n };
const score = row => ({ numerator: BigInt(row.correct) * 100n, denominator: BigInt(row.total) });
const pointsValue = value => Number((value.numerator * 1_000_000_000n + value.denominator / 2n) / value.denominator) / 1e9;
const percentOf = row => row.total ? 100 * row.correct / row.total : null;

function periodBound(value, upper) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) fail(400, 'Informe uma data válida.');
  const day = new Date(value + 'T00:00:00-03:00');
  if (Number.isNaN(day.valueOf()) || day.toISOString().slice(0, 10) !== value) fail(400, 'Informe uma data válida.');
  return day.valueOf() + (upper ? 86_400_000 : 0);
}

function rankingFilters(params) {
  const text = name => params.get(name)?.trim() || '';
  const institution = text('institution');
  const mode = text('mode');
  const year = text('year') ? integer(text('year'), 1900, 2200, 'Ano') : null;
  const day = text('day') ? integer(text('day'), 1, 50, 'Dia') : null;
  const phase = text('phase');
  const session = text('session');
  const from = text('from');
  const to = text('to');
  if (institution && !Object.hasOwn(institutions, institution) || mode && !modes.has(mode) ||
      phase.length > 80 || session.length > 240 || from && to && from > to) {
    fail(400, 'Confira os filtros do ranking.');
  }
  return {
    selected: { institution, year, day, mode, phase, session, from, to },
    matches: [
      institution && ['r.institution = ?', institution],
      year && ['r.year = ?', year],
      day && ['r.day = ?', day],
      phase && ['r.phase = ?', phase],
      mode && ['r.mode = ?', mode],
      session && ['r.canonical = ?', session],
      from && ['r.finished >= ?', periodBound(from, false)],
      to && ['r.finished < ?', periodBound(to, true)]
    ].filter(Boolean),
    limit: integer(text('limit') || 20, 1, 100, 'Limite'),
    page: integer(text('page') || 1, 1, 1_000_000, 'Página')
  };
}

function makeRecord(metric, row) {
  return {
    attemptId: row.attempt_id, metric, finished: row.finished, elapsedMs: row.elapsed_ms,
    mode: row.mode, exam: { id: row.exam_id, meta: decode(row.meta), official: Boolean(row.official) },
    correct: row.correct, total: row.total, percent: percentOf(row),
    value: metric === 'time' ? row.elapsed_ms : metric === 'correct' ? row.correct : percentOf(row)
  };
}

function recordGroup(metric, row) {
  return encode(metric === 'time'
    ? [metric, row.canonical, row.authorized_ms, row.mode]
    : [metric, row.canonical]);
}

function recordCandidates(rows) {
  const best = new Map();
  for (const row of rows) {
    if (!row.total) continue;
    for (const metric of recordMetrics) {
      if (metric === 'time' && (row.blank > 0 || 100 * row.correct <= 70 * row.total || row.elapsed_ms === null)) continue;
      const group = recordGroup(metric, row);
      const previous = best.get(group);
      const difference = !previous ? -1 : metric === 'time' ? row.elapsed_ms - previous.elapsed_ms :
        metric === 'correct' ? previous.correct - row.correct : orderPoints(score(row), score(previous));
      if (difference < 0 || difference === 0 && row.finished < previous.finished) best.set(group, row);
    }
  }
  return best;
}

export function createProfileRanking(db, { clock = Date.now, moderationToken = process.env.NOTCH_MODERATION_TOKEN, listAwards = () => [] } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notch_profiles (
      owner TEXT PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
      nickname_key TEXT UNIQUE,
      settings TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notch_deliveries (
      attempt_id TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
      exam_id TEXT NOT NULL, canonical TEXT NOT NULL, official INTEGER NOT NULL,
      institution TEXT NOT NULL, year INTEGER NOT NULL, phase TEXT NOT NULL, day INTEGER NOT NULL,
      format TEXT NOT NULL, mode TEXT NOT NULL, finished INTEGER NOT NULL,
      correct INTEGER NOT NULL, total INTEGER NOT NULL, blank INTEGER NOT NULL,
      elapsed_ms INTEGER, authorized_ms INTEGER NOT NULL, meta TEXT NOT NULL,
      stats TEXT NOT NULL, key_version TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notch_deliveries_filters ON notch_deliveries(institution,year,phase,day,mode,finished);
    CREATE INDEX IF NOT EXISTS notch_deliveries_canonical ON notch_deliveries(canonical,finished);
    CREATE INDEX IF NOT EXISTS notch_deliveries_recent ON notch_deliveries(finished);
    CREATE TABLE IF NOT EXISTS notch_result_revisions (
      id INTEGER PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      key_version TEXT NOT NULL, changed INTEGER NOT NULL, stats TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notch_profile_removals (
      owner TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      field TEXT NOT NULL, content_hash TEXT NOT NULL, reason TEXT NOT NULL, removed INTEGER NOT NULL,
      PRIMARY KEY(owner,field,content_hash)
    );
    CREATE TABLE IF NOT EXISTS notch_profile_media (
      owner TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('avatar','banner')), mime TEXT NOT NULL,
      bytes BLOB NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner,kind)
    );
    UPDATE notch_profiles
      SET settings=json_insert(settings, '$.preferredName', '', '$.tourCompleted', json('false'))
      WHERE json_type(settings, '$.preferredName') IS NULL OR json_type(settings, '$.tourCompleted') IS NULL;
  `);

  const accountSelect = `SELECT a.id,p.settings,
    (SELECT json_group_array(json_array(field,content_hash)) FROM notch_profile_removals WHERE owner=a.id) AS removals,
    (SELECT digest FROM notch_profile_media WHERE owner=a.id AND kind='avatar') AS avatar_hash,
    (SELECT digest FROM notch_profile_media WHERE owner=a.id AND kind='banner') AS banner_hash
    FROM auth_users a LEFT JOIN notch_profiles p ON p.owner=a.id`;
  const accountLookup = db.prepare(accountSelect + ' WHERE a.id=?');
  const getAccounts = db.prepare(accountSelect);
  const accountByHandle = handle => getAccounts.all().find(entry => handleFor(entry.id) === handle);
  const removePublicContent = db.prepare(`INSERT INTO notch_profile_removals(owner,field,content_hash,reason,removed)
    VALUES(?,?,?,?,?) ON CONFLICT(owner,field,content_hash) DO NOTHING`);
  const moderatorSecret = moderationToken ? Buffer.from(moderationToken) : null;
  const findMedia = db.prepare('SELECT bytes,mime FROM notch_profile_media WHERE owner=? AND kind=?');
  const putMedia = db.prepare(`INSERT INTO notch_profile_media(owner,kind,mime,bytes,digest) VALUES(?,?,?,?,?)
    ON CONFLICT(owner,kind) DO UPDATE SET mime=excluded.mime,bytes=excluded.bytes,digest=excluded.digest`);
  const deleteMedia = db.prepare('DELETE FROM notch_profile_media WHERE owner=? AND kind=?');
  const nicknameTaken = db.prepare('SELECT 1 FROM notch_profiles WHERE nickname_key=? AND owner<>?');
  const writeSettings = db.prepare(`INSERT INTO notch_profiles(owner,nickname_key,settings) VALUES(?,?,?)
    ON CONFLICT(owner) DO UPDATE SET nickname_key=excluded.nickname_key,settings=excluded.settings`);
  const getDelivery = db.prepare('SELECT stats,key_version FROM notch_deliveries WHERE attempt_id=?');
  const storeDelivery = db.prepare(`INSERT INTO notch_deliveries(
    attempt_id,exam_id,canonical,official,institution,year,phase,day,format,mode,finished,correct,total,blank,
    elapsed_ms,authorized_ms,meta,stats,key_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(attempt_id) DO UPDATE SET exam_id=excluded.exam_id,canonical=excluded.canonical,official=excluded.official,
    institution=excluded.institution,year=excluded.year,phase=excluded.phase,day=excluded.day,format=excluded.format,
    mode=excluded.mode,finished=excluded.finished,correct=excluded.correct,total=excluded.total,blank=excluded.blank,
    elapsed_ms=excluded.elapsed_ms,authorized_ms=excluded.authorized_ms,meta=excluded.meta,
    stats=excluded.stats,key_version=excluded.key_version`);
  const audit = db.prepare('INSERT INTO notch_result_revisions(attempt_id,key_version,changed,stats) VALUES(?,?,?,?)');
  const userAttempts = db.prepare(`SELECT a.*,e.meta AS exam_meta,e.owner AS exam_owner,r.stats AS result_stats,r.canonical,r.elapsed_ms AS delivered_ms
    FROM attempts a JOIN exams e ON e.id=a.exam_id LEFT JOIN notch_deliveries r ON r.attempt_id=a.id
    WHERE a.owner=? ORDER BY a.started DESC,a.id`);

  function recordResult(attempt, exam, result) {
    if (!result || attempt.finished === null || attempt.finished === undefined) return;
    const meta = exam.meta;
    const { correct = 0, total = 0, blank = 0 } = result.overall ?? {};
    const stats = encode({ overall: result.overall ?? null, areas: result.areas ?? {} });
    const version = String(result.keyVersion ?? attempt.key_version ?? exam.meta.keyVersion ?? '');
    const previous = getDelivery.get(attempt.id);
    const mode = modes.has(attempt.mode) ? attempt.mode : 'legacy';
    const elapsedMs = Math.max(0, attempt.finished - attempt.started - (attempt.paused_ms ?? 0));
    const authorizedMs = Number(meta.duration) * 60_000 || Math.max(0, attempt.deadline - attempt.started);
    storeDelivery.run(attempt.id, exam.id, canonicalSession(exam), Number(exam.owner === officialOwner),
      meta.institution ?? '', meta.year ?? 0, meta.phase ?? '', meta.day ?? 0, meta.format ?? '', mode,
      attempt.finished, correct, total, blank, elapsedMs, authorizedMs, encode(examInfo(exam.id, meta).meta), stats, version);
    if (!previous || previous.stats !== stats || previous.key_version !== version) audit.run(attempt.id, version, clock(), stats);
  }

  function deliveries(matches = [], pagination) {
    const where = matches.length ? ' WHERE ' + matches.map(([clause]) => clause).join(' AND ') : '';
    const parameters = matches.flatMap(([, ...values]) => values);
    if (pagination) parameters.push(pagination.limit, (pagination.page - 1) * pagination.limit);
    return db.prepare(`SELECT r.*,a.owner,
      EXISTS(SELECT 1 FROM notch_deliveries prior JOIN attempts previous ON previous.id=prior.attempt_id
        WHERE previous.owner=a.owner AND prior.canonical=r.canonical AND
          (prior.finished,previous.started,prior.attempt_id)<(r.finished,a.started,r.attempt_id)) AS repeated
      FROM notch_deliveries r JOIN attempts a ON a.id=r.attempt_id${where}
      ORDER BY r.finished DESC,r.attempt_id${pagination ? ' LIMIT ? OFFSET ?' : ''}`).all(...parameters);
  }

  function settings(entry) {
    const stored = entry.settings ? decode(entry.settings) : null;
    return { nickname: '', preferredName: '', tourCompleted: false, avatar: 'estrela', bio: '', goalNote: '',
      institutions: [], goal: null, pins: [], awardPins: [], ...stored, visibility: { ...defaultVisibility, ...stored?.visibility } };
  }

  function publicIdentity(entry, profile = settings(entry), removed = removedFields(entry, profile)) {
    const handle = handleFor(entry.id);
    return { handle, nickname: profile.visibility.discoverable && !removed.has('nickname') && profile.nickname || handle };
  }

  function publicRecord(record) {
    const { attemptId, ...safe } = record;
    return { ...safe, exam: examInfo(record.exam.id, record.exam.meta, record.exam.official) };
  }

  function profileRecords(rows, pins) {
    const all = recordCandidates(rows);
    const index = new Map(rows.map(row => [row.attempt_id, row]));
    const records = [];
    for (const [group, row] of all) records.push(makeRecord(decode(group)[0], row));
    const pinnedRecords = pins.flatMap(pin => {
      const original = index.get(pin.attemptId);
      if (!original) return [];
      const current = all.get(recordGroup(pin.metric, original));
      return current ? [makeRecord(pin.metric, current)] : [];
    });
    return { records, pinnedRecords };
  }

  function disclosed(entry, profile, pinnedRecords) {
    const visible = profile.visibility;
    const removed = removedFields(entry, profile);
    return {
      ...publicIdentity(entry, profile, removed),
      avatar: visible.discoverable ? profile.avatar : 'estrela',
      avatarImage: visible.discoverable && visible.avatar && !removed.has('avatar') ? profileImage(entry, 'avatar') : null,
      bannerImage: visible.discoverable && visible.banner && !removed.has('banner') ? profileImage(entry, 'banner') : null,
      bio: visible.discoverable && visible.bio && !removed.has('bio') ? profile.bio : '',
      goalNote: visible.discoverable && visible.goal && !removed.has('goal') ? profile.goalNote : '',
      goal: visible.discoverable && visible.goal && !removed.has('goal') ? profile.goal : null,
      institutions: visible.discoverable && visible.institutions ? profile.institutions : [],
      records: visible.discoverable && visible.records && !removed.has('records') ? pinnedRecords.map(publicRecord) : [],
      awards: visible.discoverable && visible.awards ? listAwards(entry.id).filter(award => profile.awardPins.includes(award.kind)) : [],
      discoverable: visible.discoverable
    };
  }

  function goalProgress(goal, rows) {
    if (!goal) return null;
    let best = null;
    const area = normalizeArea(goal.area);
    for (const row of rows) {
      if (row.institution !== goal.institution || goal.year && row.year !== goal.year) continue;
      const stats = decode(row.stats);
      const stat = area ? Object.entries(stats.areas).find(([name]) => normalizeArea(name) === area)?.[1] : stats.overall;
      if (!stat?.total) continue;
      const value = goal.metric === 'correct' ? stat.correct : percentOf(stat);
      if (!best || value > best.value) {
        best = { value, target: goal.target, ratio: Math.min(1, value / goal.target), attemptId: row.attempt_id,
          exam: { id: row.exam_id, meta: decode(row.meta) } };
      }
    }
    return best ?? { value: 0, target: goal.target, ratio: 0, attemptId: null, exam: null };
  }

  function privateProfile(account) {
    const entry = accountLookup.get(account.id);
    const profile = settings(entry);
    const deliveryRows = deliveries([['a.owner=?', account.id]]);
    const { records, pinnedRecords } = profileRecords(deliveryRows, profile.pins);
    const deliveryIndex = new Map(deliveryRows.map(row => [row.attempt_id, row]));
    const history = userAttempts.all(account.id).map(attempt => ({
      id: attempt.id, comparison: attempt.room_id ?? attempt.exam_id, language: attempt.language, started: attempt.started, finished: attempt.finished, deadline: attempt.deadline,
      elapsedMs: attempt.delivered_ms, mode: modes.has(attempt.mode) ? attempt.mode : 'legacy',
      repeated: Boolean(deliveryIndex.get(attempt.id)?.repeated),
      exam: { ...examInfo(attempt.exam_id, decode(attempt.exam_meta)), official: attempt.exam_owner === officialOwner },
      result: attempt.result_stats ? decode(attempt.result_stats) : null
    }));
    return {
      profile: { ...profile, handle: handleFor(entry.id), avatarImage: profileImage(entry, 'avatar'),
        bannerImage: profileImage(entry, 'banner'), pins: pinnedRecords.map(({ attemptId, metric }) => ({ attemptId, metric })) },
      progress: goalProgress(profile.goal, deliveryRows), awards: listAwards(entry.id),
      records, pinnedRecords, history, moderatedFields: [...removedFields(entry, profile)],
      publicProfile: disclosed(entry, profile, pinnedRecords)
    };
  }

  function patchProfile(account, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Informe os campos do perfil.');
    const entry = accountLookup.get(account.id);
    const profile = settings(entry);
    if ('nickname' in input) {
      profile.nickname = clearText(input.nickname, 32, 'O apelido').normalize('NFKC');
      if (profile.nickname && (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{1,31}$/u.test(profile.nickname) ||
          /^estudante-[a-f\d]{16}$/i.test(profile.nickname))) {
        fail(400, 'Use de 2 a 32 letras, números, hífens ou sublinhados no apelido.');
      }
    }
    if ('preferredName' in input) {
      if (typeof input.preferredName !== 'string' || /\p{Cc}/u.test(input.preferredName) || [...input.preferredName.trim()].length > 40) {
        fail(400, 'Informe um nome de preferência de até 40 caracteres, sem caracteres de controle.');
      }
      profile.preferredName = input.preferredName.trim();
    }
    if ('tourCompleted' in input) {
      if (typeof input.tourCompleted !== 'boolean') fail(400, 'Informe se a apresentação foi concluída.');
      profile.tourCompleted = input.tourCompleted;
    }
    for (const [field, max, label] of [['bio', 240, 'A bio'], ['goalNote', 140, 'A meta em uma frase']]) {
      if (field in input) profile[field] = clearText(input[field], max, label);
    }
    if ('avatar' in input) {
      if (!avatars.has(input.avatar)) fail(400, 'Escolha um dos avatares disponíveis.');
      profile.avatar = input.avatar;
    }
    if ('institutions' in input) {
      if (!Array.isArray(input.institutions) || input.institutions.length > 4 ||
          !input.institutions.every(name => typeof name === 'string' && Object.hasOwn(institutions, name))) {
        fail(400, 'Escolha as bancas disponíveis.');
      }
      profile.institutions = [...new Set(input.institutions)];
    }
    if ('goal' in input) {
      const goal = input.goal;
      if (goal !== null && (!goal || !Object.hasOwn(institutions, goal.institution) ||
          !['percent', 'correct'].includes(goal.metric))) fail(400, 'Confira a banca e a métrica da meta.');
      profile.goal = goal && {
        institution: goal.institution,
        year: goal.year ? integer(goal.year, 1900, 2200, 'Ano') : null,
        area: goal.area ? clearText(goal.area, 80, 'A área') : '',
        metric: goal.metric,
        target: integer(goal.target, 1, goal.metric === 'percent' ? 100 : 300, 'Alvo')
      };
    }
    if ('visibility' in input) {
      if (!input.visibility || typeof input.visibility !== 'object' || Array.isArray(input.visibility)) {
        fail(400, 'Confira as opções de privacidade.');
      }
      for (const key of Object.keys(defaultVisibility)) {
        if (key in input.visibility) {
          if (typeof input.visibility[key] !== 'boolean') fail(400, 'Confira as opções de privacidade.');
          profile.visibility[key] = input.visibility[key];
        }
      }
    }
    if ('pins' in input) {
      if (!Array.isArray(input.pins) || input.pins.length > 3 ||
          input.pins.some(pin => !pin || typeof pin.attemptId !== 'string' || !recordMetrics.has(pin.metric))) {
        fail(400, 'Selecione até três recordes reais.');
      }
      const { records } = profileRecords(deliveries([['a.owner=?', account.id]]), []);
      const ids = new Set(records.map(record => encode([record.metric, record.attemptId])));
      const requested = input.pins.map(pin => encode([pin.metric, pin.attemptId]));
      if (new Set(requested).size !== requested.length || requested.some(pin => !ids.has(pin))) {
        fail(400, 'Selecione recordes atuais do seu histórico.');
      }
      profile.pins = input.pins.map(({ metric, attemptId }) => ({ metric, attemptId }));
    }
    if ('awardPins' in input) {
      const available = new Set(listAwards(account.id).map(award => award.kind));
      if (!Array.isArray(input.awardPins) || input.awardPins.length > 3 ||
          new Set(input.awardPins).size !== input.awardPins.length || input.awardPins.some(id => !available.has(id))) {
        fail(400, 'Escolha até três conquistas que você já recebeu.');
      }
      profile.awardPins = input.awardPins;
    }
    const nicknameKey = normalize(profile.nickname) || null;
    if (nicknameKey && nicknameTaken.get(nicknameKey, account.id)) fail(409, 'Este apelido já está em uso.');
    writeSettings.run(account.id, nicknameKey, encode(profile));
    return privateProfile(account);
  }

  function ranking(account, filters) {
    const members = getAccounts.all().map(entry => ({ ...publicIdentity(entry), owner: entry.id, best: new Map() }));
    const memberIndex = new Map(members.map(member => [member.owner, member]));
    const sessions = deliveries([...filters.matches, ['r.official=?', 1], ['r.mode=?', 'timed'], ['r.total>?', 0]]);
    for (const row of sessions) {
      const member = memberIndex.get(row.owner);
      if (!member) continue;
      const prior = member.best.get(row.canonical);
      if (!prior || orderPoints(score(row), score(prior)) < 0) member.best.set(row.canonical, row);
    }
    for (const member of members) member.points = [...member.best.values()].reduce((total, row) => sum(total, score(row)), zero);
    members.sort((left, right) => orderPoints(left.points, right.points) ||
      collator.compare(left.nickname, right.nickname) || left.handle.localeCompare(right.handle));
    let position = 0;
    const rows = members.map((member, i) => {
      if (i === 0 || orderPoints(member.points, members[i - 1].points) !== 0) position = i + 1;
      return { handle: member.handle, nickname: member.nickname, position, points: pointsValue(member.points), sessions: member.best.size };
    });
    const current = members.findIndex(member => member.owner === account?.id);
    const first = (filters.page - 1) * filters.limit;
    return {
      members, rows,
      page: {
        rows: rows.slice(first, first + filters.limit), total: rows.length, page: filters.page, limit: filters.limit,
        mine: current < 0 ? null : rows[current],
        minePage: current < 0 ? null : Math.floor(current / filters.limit) + 1,
        nearby: current < 0 ? [] : rows.slice(Math.max(0, current - 2), current + 3), filters: filters.selected
      }
    };
  }

  function publicResults(filters) {
    const members = new Map(getAccounts.all().map(entry => [entry.id, publicIdentity(entry)]));
    const matches = [['a.owner IN (SELECT id FROM auth_users)'], ...filters.matches];
    const where = matches.map(([clause]) => clause).join(' AND ');
    const { total } = db.prepare(`SELECT count(*) AS total FROM notch_deliveries r JOIN attempts a ON a.id=r.attempt_id WHERE ${where}`)
      .get(...matches.flatMap(([, ...values]) => values));
    const rows = deliveries(matches, filters);
    return {
      rows: rows.map(row => ({
        ...members.get(row.owner), exam: examInfo(row.exam_id, decode(row.meta), Boolean(row.official)),
        mode: row.mode, correct: row.correct, total: row.total, percent: percentOf(row),
        status: row.total > 0 ? 'objective' : /^discurs/i.test(row.format) ? 'discursive' : 'unscored',
        elapsedMs: row.elapsed_ms, finished: row.finished, repeated: Boolean(row.repeated)
      })),
      total, page: filters.page, limit: filters.limit, filters: filters.selected
    };
  }

  function requireModerator(authorization) {
    if (!moderatorSecret) fail(404, 'Moderação indisponível.');
    const token = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const supplied = Buffer.from(token);
    if (supplied.length !== moderatorSecret.length || !timingSafeEqual(supplied, moderatorSecret)) {
      fail(403, 'Acesso de moderação recusado.');
    }
  }

  function moderate(handle, input) {
    if (!Array.isArray(input?.fields) || !input.fields.length || input.fields.length > removableFields.size ||
        !input.fields.every(field => removableFields.has(field))) fail(400, 'Indique os campos públicos a remover.');
    const reason = clearText(input.reason, 240, 'O motivo');
    if (!reason) fail(400, 'Informe o motivo da remoção.');
    const fields = [...new Set(input.fields)];
    const owner = accountByHandle(handle)?.id;
    if (!owner) fail(404, 'Perfil público indisponível.');

    db.exec('BEGIN IMMEDIATE');
    try {
      const entry = accountLookup.get(owner);
      const profile = settings(entry);
      const now = clock();
      for (const field of fields) removePublicContent.run(owner, field, publicContentHash(profile, field, entry), reason, now);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { handle, removed: fields };
  }

  function publicAccount(owner) {
    const entry = accountLookup.get(owner);
    if (!entry) return null;
    const profile = settings(entry);
    const removed = removedFields(entry, profile);
    return { ...publicIdentity(entry, profile, removed), avatar: profile.visibility.discoverable ? profile.avatar : 'estrela',
      avatarImage: profile.visibility.discoverable && profile.visibility.avatar && !removed.has('avatar') ? profileImage(entry, 'avatar') : null };
  }

  async function handle({ method, path, searchParams, account, authorization, contentType, readJson, readBody, send, sendMedia }) {
    if (path === '/api/profile' && ['GET', 'PATCH'].includes(method)) {
      if (!account) fail(401, 'Entre na sua conta para acessar o perfil.');
      send(method === 'GET' ? privateProfile(account) : patchProfile(account, await readJson()));
      return true;
    }
    const removal = path.match(/^\/api\/profiles\/(estudante-[a-f\d]{16})\/moderate$/);
    if (method === 'POST' && removal) {
      requireModerator(authorization);
      send(moderate(removal[1], await readJson()));
      return true;
    }
    const upload = path.match(/^\/api\/profile\/media\/(avatar|banner)$/);
    if (upload && ['PUT', 'DELETE'].includes(method)) {
      if (!account) fail(401, 'Entre na sua conta para editar suas imagens.');
      const kind = upload[1];
      if (method === 'PUT') {
        const bytes = sanitizeProfileImage(await readBody(mediaLimits[kind].bytes), contentType, kind);
        putMedia.run(account.id, kind, contentType, bytes, createHash('sha256').update(bytes).digest('hex'));
      } else deleteMedia.run(account.id, kind);
      send({ kind, url: profileImage(accountLookup.get(account.id), kind) });
      return true;
    }
    const image = path.match(/^\/api\/profile\/media\/(estudante-[a-f\d]{16})\/(avatar|banner)$/);
    if (method === 'GET' && image) {
      const [, handle, kind] = image;
      const entry = accountByHandle(handle);
      if (!entry) fail(404, 'Imagem indisponível.');
      const profile = settings(entry);
      const visible = profile.visibility.discoverable && profile.visibility[kind] && !removedFields(entry, profile).has(kind);
      const media = (account?.id === entry.id || visible) && findMedia.get(entry.id, kind);
      if (!media) fail(404, 'Imagem indisponível.');
      sendMedia(media.bytes, media.mime);
      return true;
    }
    if (method !== 'GET') return false;
    const publicMatch = path.match(/^\/api\/profiles\/(estudante-[a-f\d]{16})$/);
    if (publicMatch) {
      const entry = accountByHandle(publicMatch[1]);
      if (!entry || !settings(entry).visibility.discoverable) fail(404, 'Perfil público indisponível.');
      const profile = settings(entry);
      const pins = profile.visibility.records ? profileRecords(deliveries([['a.owner=?', entry.id]]), profile.pins).pinnedRecords : [];
      send({ profile: disclosed(entry, profile, pins) });
      return true;
    }
    const match = path.match(/^\/api\/ranking(?:\/(results|estudante-[a-f\d]{16}))?$/);
    if (!match) return false;
    const filters = rankingFilters(searchParams);
    if (match[1] === 'results') {
      send(publicResults(filters));
      return true;
    }
    const standings = ranking(account, filters);
    if (!match[1]) send(standings.page);
    else {
      const index = standings.rows.findIndex(row => row.handle === match[1]);
      if (index === -1) fail(404, 'Participante indisponível.');
      const breakdown = [...standings.members[index].best.values()].map(row => ({
        exam: examInfo(row.exam_id, decode(row.meta)), points: percentOf(row),
        correct: row.correct, total: row.total, elapsedMs: row.elapsed_ms,
        finished: row.finished, mode: row.mode, repeated: Boolean(row.repeated)
      }));
      send({ student: standings.rows[index], breakdown });
    }
    return true;
  }

  return { handle, recordResult, requireModerator, publicAccount, resolveHandle: handle => accountByHandle(handle)?.id ?? null };
}
