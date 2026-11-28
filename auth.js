import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sessionSeconds = 30 * 24 * 60 * 60;
const rateWindow = 15 * 60 * 1000;
const digest = token => createHash('sha256').update(token).digest('hex');
const guestPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const tokenPattern = /^[\w-]{43}$/;
const hashSize = 64;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function fail(status, message, retryAfter) {
  throw Object.assign(new Error(message), { status, retryAfter });
}

function cookieValue(req, name) {
  const cookie = req.headers.cookie?.split(';').find(part => part.trimStart().startsWith(name + '='));
  return cookie?.trim().slice(name.length + 1) ?? '';
}

function setCookie(req, res, name, value, maxAge) {
  const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  const attributes = '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '');
  const otherCookies = (res.getHeader('Set-Cookie') ?? []).filter(cookie => !cookie.startsWith(name + '='));
  res.setHeader('Set-Cookie', [...otherCookies, name + '=' + value + attributes]);
}

function credentials(input, register) {
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = input?.password;
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail(400, 'Informe um e-mail válido.');
  }
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
    fail(400, 'Informe uma senha de até 256 bytes.');
  }
  if (register && (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))) {
    fail(400, 'Informe um nome com 2 a 80 caracteres.');
  }
  if (register && [...password].length < 8) fail(400, 'Escolha uma senha com pelo menos 8 caracteres.');
  return { email, password, name };
}

export function publicUser(account) {
  return account ? { name: account.name, email: account.email } : null;
}

export function createAuth(db, clock) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      salt BLOB NOT NULL, password_hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_expires ON auth_sessions(expires);
    CREATE TABLE IF NOT EXISTS auth_claimed_guests (id TEXT PRIMARY KEY);
  `);
  const claimed = db.prepare('SELECT 1 FROM auth_claimed_guests WHERE id=?');
  const claim = db.prepare('INSERT INTO auth_claimed_guests(id) VALUES(?) ON CONFLICT DO NOTHING');
  const findAccount = db.prepare('SELECT id,name,email,salt,password_hash FROM auth_users WHERE email=?');
  const insertAccount = db.prepare('INSERT INTO auth_users(id,name,email,salt,password_hash) VALUES (?,?,?,?,?) ON CONFLICT(email) DO NOTHING');
  const findSession = db.prepare(`SELECT a.id,a.name,a.email FROM auth_users a
    JOIN auth_sessions s ON a.id=s.user_id WHERE s.token_hash=? AND s.expires>?`);
  const removeSession = db.prepare('DELETE FROM auth_sessions WHERE token_hash=?');
  const removeExpired = db.prepare('DELETE FROM auth_sessions WHERE expires<=?');
  const insertSession = db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires) VALUES(?,?,?)');
  const moveExams = db.prepare('UPDATE exams SET owner=? WHERE owner=?');
  const moveAttempts = db.prepare('UPDATE attempts SET owner=? WHERE owner=?');
  const dummySalt = randomBytes(16);
  const dummyHash = randomBytes(hashSize);
  const limits = new Map();
  let nextCleanup = 0;

  function limit(address, email, register) {
    const now = clock();
    if (now >= nextCleanup) {
      for (const [key, entry] of limits) if (entry.ends <= now) limits.delete(key);
      nextCleanup = now + 60_000;
    }
    const keyPrefix = register ? 'register:' : 'login:';
    const checks = [['ip:' + address, register ? 12 : 50], ['email:' + digest(email), register ? 5 : 10]];
    const entries = checks.map(([key, max]) => {
      const current = limits.get(keyPrefix + key);
      if (current && current.ends > now && current.count >= max) {
        fail(429, 'Muitas tentativas. Tente novamente em alguns minutos.', Math.ceil((current.ends - now) / 1000));
      }
      if (limits.size >= 10000 && !current) {
        fail(429, 'Muitas tentativas. Tente novamente em alguns minutos.', 60);
      }
      return [keyPrefix + key, current?.ends > now ? current : { ends: now + rateWindow, count: 0 }];
    });
    for (const [key, entry] of entries) limits.set(key, { ends: entry.ends, count: entry.count + 1 });
  }

  function requestIdentity(req, res) {
    const rawGuest = cookieValue(req, 'prova');
    const guest = guestPattern.test(rawGuest) && !claimed.get(rawGuest) ? rawGuest : randomUUID();
    if (rawGuest !== guest) setCookie(req, res, 'prova', guest, 365 * 24 * 60 * 60);
    const token = cookieValue(req, 'notch_session');
    const session = tokenPattern.test(token) ? digest(token) : null;
    const account = session ? findSession.get(session, clock()) : null;
    return { guest, session, account, owner: account?.id ?? guest };
  }

  function assertCurrentGuest(owner) {
    if (guestPattern.test(owner) && claimed.get(owner)) {
      fail(409, 'A sessão de visitante foi transferida para sua conta. Atualize a página.');
    }
  }

  function logOut(req, res, identity) {
    if (identity.session) removeSession.run(identity.session);
    setCookie(req, res, 'notch_session', '', 0);
    return { user: null };
  }

  async function signIn(req, res, identity, input, register) {
    if (register && identity.account) fail(409, 'Saia da conta atual antes de criar outra.');
    const { email, password, name } = credentials(input, register);
    limit(req.socket.remoteAddress ?? 'local', email, register);
    const existing = register ? null : findAccount.get(email);
    const salt = register ? randomBytes(16) : existing?.salt ?? dummySalt;
    const passwordHash = await derive(password, salt, hashSize, scryptOptions);
    if (!register && (!timingSafeEqual(passwordHash, existing?.password_hash ?? dummyHash) || !existing)) {
      fail(401, 'E-mail ou senha incorretos.');
    }
    const account = existing ?? { id: 'account:' + randomUUID(), email, name };
    const token = randomBytes(32).toString('base64url');
    const now = clock();

    db.exec('BEGIN IMMEDIATE');
    try {
      if (register) {
        if (!insertAccount.run(account.id, name, email, salt, passwordHash).changes) {
          fail(409, 'Já existe uma conta com este e-mail.');
        }
        if (!claim.run(identity.guest).changes) {
          fail(409, 'A sessão mudou. Atualize a página e tente novamente.');
        }
        moveExams.run(account.id, identity.guest);
        moveAttempts.run(account.id, identity.guest);
      }
      if (identity.session) removeSession.run(identity.session);
      removeExpired.run(now);
      insertSession.run(digest(token), account.id, now + sessionSeconds * 1000);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    if (register) setCookie(req, res, 'prova', randomUUID(), 365 * 24 * 60 * 60);
    setCookie(req, res, 'notch_session', token, sessionSeconds);
    return { user: publicUser(account) };
  }

  return { requestIdentity, assertCurrentGuest, logOut, signIn };
}
