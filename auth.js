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

function validateEmail(input) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail(400, 'Informe um e-mail válido.');
  }
  return email;
}

function validatePassword(password, changing) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
    fail(400, 'Informe uma senha de até 256 bytes.');
  }
  if (changing && [...password].length < 8) fail(400, 'Escolha uma senha com pelo menos 8 caracteres.');
  return password;
}

function credentials(input, register) {
  const email = validateEmail(input?.email);
  const password = validatePassword(input?.password, register);
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (register && (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))) {
    fail(400, 'Informe um nome com 2 a 80 caracteres.');
  }
  return { email, password, name };
}

export function publicUser(account) {
  return account ? { name: account.name, email: account.email } : null;
}

export function createAuth(db, clock, { onClaimGuest, mailer } = {}) {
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
    CREATE TABLE IF NOT EXISTS auth_verified_email (
      user_id TEXT PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
      verified_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_email_tokens (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
      UNIQUE(user_id,purpose)
    );
    CREATE TABLE IF NOT EXISTS auth_recovery_codes (
      user_id TEXT PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL
    );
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
  const revokeAccountSessions = db.prepare('DELETE FROM auth_sessions WHERE user_id=?');
  const findRecovery = db.prepare('SELECT code_hash FROM auth_recovery_codes WHERE user_id=?');
  const storeRecovery = db.prepare(`INSERT INTO auth_recovery_codes(user_id,code_hash) VALUES(?,?)
    ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash`);
  const consumeRecovery = db.prepare('DELETE FROM auth_recovery_codes WHERE user_id=? AND code_hash=?');
  const updatePassword = db.prepare('UPDATE auth_users SET salt=?,password_hash=? WHERE id=?');
  const moveExams = db.prepare('UPDATE exams SET owner=? WHERE owner=?');
  const moveAttempts = db.prepare('UPDATE attempts SET owner=? WHERE owner=?');
  const verifiedEmail = db.prepare('SELECT verified_at FROM auth_verified_email WHERE user_id=?');
  const setVerified = db.prepare('INSERT OR IGNORE INTO auth_verified_email VALUES(?,?)');
  const outstandingMail = db.prepare('SELECT created FROM auth_email_tokens WHERE user_id=? AND purpose=?');
  const storeMail = db.prepare(`INSERT INTO auth_email_tokens VALUES(?,?,?,?,?)
    ON CONFLICT(user_id,purpose) DO UPDATE SET token_hash=excluded.token_hash,created=excluded.created,expires=excluded.expires`);
  const findMail = db.prepare('SELECT user_id FROM auth_email_tokens WHERE token_hash=? AND purpose=? AND expires>?');
  const discardMail = db.prepare('DELETE FROM auth_email_tokens WHERE token_hash=?');
  const discardRecoveryMail = db.prepare("DELETE FROM auth_email_tokens WHERE user_id=? AND purpose='reset'");
  const dummySalt = randomBytes(16);
  const dummyHash = randomBytes(hashSize);
  const limits = new Map();
  let nextCleanup = 0;

  function limit(address, email, action) {
    const now = clock();
    if (now >= nextCleanup) {
      for (const [key, entry] of limits) if (entry.ends <= now) limits.delete(key);
      nextCleanup = now + 60_000;
    }
    const keyPrefix = action + ':';
    const checks = [['ip:' + address, action === 'login' ? 50 : 12], ['email:' + digest(email), action === 'login' ? 10 : 5]];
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
    if (register && 'claimGuest' in input && typeof input.claimGuest !== 'boolean') {
      fail(400, 'Confirme se deseja vincular as tentativas de visitante.');
    }
    limit(req.socket.remoteAddress ?? 'local', email, register ? 'register' : 'login');
    const existing = register ? null : findAccount.get(email);
    const salt = register ? randomBytes(16) : existing?.salt ?? dummySalt;
    const passwordHash = await derive(password, salt, hashSize, scryptOptions);
    if (!register && (!timingSafeEqual(passwordHash, existing?.password_hash ?? dummyHash) || !existing)) {
      fail(401, 'E-mail ou senha incorretos.');
    }
    const account = existing ?? { id: 'account:' + randomUUID(), email, name };
    const token = randomBytes(32).toString('base64url');
    const now = clock();
    const claimGuest = register && input.claimGuest !== false;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (register) {
        if (!insertAccount.run(account.id, name, email, salt, passwordHash).changes) {
          fail(409, 'Já existe uma conta com este e-mail.');
        }
      } else {
        const current = findAccount.get(email);
        if (!current || !timingSafeEqual(current.password_hash, passwordHash)) fail(401, 'E-mail ou senha incorretos.');
      }
      if (claimGuest) {
        if (!claim.run(identity.guest).changes) {
          fail(409, 'A sessão mudou. Atualize a página e tente novamente.');
        }
        moveExams.run(account.id, identity.guest);
        moveAttempts.run(account.id, identity.guest);
        onClaimGuest?.(identity.guest, account.id);
      }
      if (identity.session) removeSession.run(identity.session);
      removeExpired.run(now);
      insertSession.run(digest(token), account.id, now + sessionSeconds * 1000);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    if (claimGuest) setCookie(req, res, 'prova', randomUUID(), 365 * 24 * 60 * 60);
    setCookie(req, res, 'notch_session', token, sessionSeconds);
    return { user: publicUser(account) };
  }

  function recoveryStatus(identity) {
    return { configured: Boolean(identity.account && findRecovery.get(identity.account.id)) };
  }

  async function recoveryCode(req, identity, input) {
    if (!identity.account) fail(401, 'Entre na sua conta para gerar um código de recuperação.');
    const password = validatePassword(input?.password, false);
    limit(req.socket.remoteAddress ?? 'local', identity.account.email, 'recovery-code');
    const account = findAccount.get(identity.account.email);
    const passwordHash = await derive(password, account.salt, hashSize, scryptOptions);
    if (!timingSafeEqual(passwordHash, account.password_hash)) fail(401, 'Senha incorreta.');
    if (!findSession.get(identity.session, clock())) fail(401, 'Sua sessão expirou. Entre novamente.');
    const code = randomBytes(16).toString('hex');
    storeRecovery.run(account.id, digest(code));
    return { code: code.toUpperCase().match(/.{4}/g).join('-') };
  }

  async function resetPassword(req, res, identity, input) {
    const email = validateEmail(input?.email);
    const password = validatePassword(input?.password, true);
    const code = typeof input?.code === 'string' ? input.code.trim().toLowerCase().replaceAll('-', '') : '';
    if (identity.account && identity.account.email !== email) fail(409, 'Saia da conta atual antes de recuperar outra.');
    limit(req.socket.remoteAddress ?? 'local', email, 'recovery-reset');
    const account = findAccount.get(email);
    const current = account && findRecovery.get(account.id);
    const codeHash = digest(/^[a-f\d]{32}$/.test(code) ? code : '');
    const expected = current?.code_hash ?? dummyHash.toString('hex').slice(0, 64);
    if (!timingSafeEqual(Buffer.from(codeHash, 'hex'), Buffer.from(expected, 'hex')) || !current) {
      fail(401, 'E-mail ou código de recuperação inválido.');
    }
    const salt = randomBytes(16);
    const passwordHash = await derive(password, salt, hashSize, scryptOptions);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!consumeRecovery.run(account.id, codeHash).changes) fail(401, 'E-mail ou código de recuperação inválido.');
      updatePassword.run(salt, passwordHash, account.id);
      discardRecoveryMail.run(account.id);
      revokeAccountSessions.run(account.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    setCookie(req, res, 'notch_session', '', 0);
    return { user: null };
  }

  function emailStatus(identity) {
    return { available: Boolean(mailer), verified: Boolean(identity.account && verifiedEmail.get(identity.account.id)) };
  }

  async function sendEmailLink(req, identity, input, purpose) {
    if (!mailer) fail(503, 'Os envios por e-mail ainda não estão configurados.');
    if (purpose === 'verify' && !identity.account) fail(401, 'Entre na conta para verificar o e-mail.');
    const email = purpose === 'verify' ? identity.account.email : validateEmail(input?.email);
    limit(req.socket.remoteAddress ?? 'local', email, 'email-' + purpose);
    const account = identity.account?.email === email ? identity.account : findAccount.get(email);
    const now = clock();
    const result = { requested: true };
    if (!account || Boolean(verifiedEmail.get(account.id)) !== (purpose === 'reset')) return result;
    const previous = outstandingMail.get(account.id, purpose);
    if (previous && now - previous.created < 60_000) return result;
    const token = randomBytes(32).toString('base64url');
    const hash = digest(token);
    const minutes = purpose === 'verify' ? 60 : 30;
    storeMail.run(hash, account.id, purpose, now, now + minutes * 60_000);
    const route = purpose === 'verify' ? 'verificar-email' : 'redefinir-senha';
    const subject = purpose === 'verify' ? 'Verifique seu e-mail na Notch' : 'Redefina sua senha da Notch';
    const url = new URL('/#' + route + '?token=' + token, mailer.origin);
    try {
      await mailer.send({ to: email, subject, text: subject + ' pelo link abaixo. Ele é válido por ' + minutes + ' minutos.\n\n' + url.href });
    } catch {
      discardMail.run(hash);
      if (purpose === 'verify') fail(503, 'O serviço de e-mail está indisponível no momento.');
    }
    return result;
  }

  async function consumeEmailLink(req, res, identity, input, purpose) {
    const token = typeof input?.token === 'string' && tokenPattern.test(input.token) ? input.token : '';
    limit(req.socket.remoteAddress ?? 'local', token, 'email-use-' + purpose);
    const hash = digest(token);
    const invalid = () => fail(401, 'O link expirou ou já foi usado. Solicite outro link.');
    const row = findMail.get(hash, purpose, clock());
    if (!row) invalid();
    if (identity.account && identity.account.id !== row.user_id) fail(409, 'Saia da conta atual antes de abrir este link.');
    const salt = purpose === 'reset' ? randomBytes(16) : null;
    const passwordHash = salt ? await derive(validatePassword(input?.password, true), salt, hashSize, scryptOptions) : null;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!findMail.get(hash, purpose, clock()) || !discardMail.run(hash).changes) invalid();
      if (salt) {
        updatePassword.run(salt, passwordHash, row.user_id);
        revokeAccountSessions.run(row.user_id);
      } else setVerified.run(row.user_id, clock());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    if (salt) setCookie(req, res, 'notch_session', '', 0);
    return salt ? { user: null } : { verified: true };
  }

  return { requestIdentity, assertCurrentGuest, logOut, signIn, recoveryStatus, recoveryCode, resetPassword,
    emailStatus, sendEmailLink, consumeEmailLink };
}
