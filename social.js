import { randomBytes, randomUUID } from 'node:crypto';

const handlePattern = 'estudante-[a-f0-9]{16}';
const pair = (first, second) => first < second ? [first, second] : [second, first];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function createSocial(db, { profiles, clock = Date.now, notify = () => {} } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notch_friend_codes (
      owner TEXT PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE, changed INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notch_friendships (
      first_owner TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      second_owner TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      requester TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      id TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('pending','accepted')),
      changed INTEGER NOT NULL, PRIMARY KEY(first_owner,second_owner), CHECK(first_owner<second_owner)
    );
    CREATE INDEX IF NOT EXISTS notch_friendships_other ON notch_friendships(second_owner);
    CREATE TABLE IF NOT EXISTS notch_friend_blocks (
      owner TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      blocked TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE, created INTEGER NOT NULL,
      PRIMARY KEY(owner,blocked)
    );
    CREATE TABLE IF NOT EXISTS notch_friend_reports (
      id TEXT PRIMARY KEY, reporter TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      reported TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE, reason TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(reporter,reported,reason)
    );
  `);

  const getCode = db.prepare('SELECT code FROM notch_friend_codes WHERE owner=?');
  const matchCode = db.prepare('SELECT owner FROM notch_friend_codes WHERE code=?');
  const saveCode = db.prepare(`INSERT INTO notch_friend_codes(owner,code,changed) VALUES(?,?,?)
    ON CONFLICT(owner) DO UPDATE SET code=excluded.code,changed=excluded.changed`);
  const findLink = db.prepare('SELECT * FROM notch_friendships WHERE first_owner=? AND second_owner=?');
  const findLinks = db.prepare('SELECT * FROM notch_friendships WHERE first_owner=? OR second_owner=? ORDER BY changed DESC,id');
  const addLink = db.prepare(`INSERT INTO notch_friendships(first_owner,second_owner,requester,id,status,changed)
    VALUES(?,?,?,?,'pending',?)`);
  const acceptLink = db.prepare("UPDATE notch_friendships SET status='accepted',changed=? WHERE id=? AND status='pending'");
  const removeLink = db.prepare('DELETE FROM notch_friendships WHERE first_owner=? AND second_owner=?');
  const blockedPair = db.prepare('SELECT 1 FROM notch_friend_blocks WHERE (owner=? AND blocked=?) OR (owner=? AND blocked=?)');
  const findBlocked = db.prepare('SELECT blocked FROM notch_friend_blocks WHERE owner=? ORDER BY created DESC,blocked');
  const addBlock = db.prepare('INSERT OR IGNORE INTO notch_friend_blocks(owner,blocked,created) VALUES(?,?,?)');
  const removeBlock = db.prepare('DELETE FROM notch_friend_blocks WHERE owner=? AND blocked=?');
  const addReport = db.prepare('INSERT OR IGNORE INTO notch_friend_reports VALUES(?,?,?,?,?)');
  const findReports = db.prepare('SELECT id,reporter,reported,reason,created FROM notch_friend_reports ORDER BY created DESC,id LIMIT 100');

  function change(work) {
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

  function friendCode(owner, rotate = false) {
    const current = getCode.get(owner);
    if (current && !rotate) return current.code.match(/.{4}/g).join('-');
    return change(() => {
      // A second instance may already have assigned the persistent initial code.
      const existing = getCode.get(owner);
      if (existing && !rotate) return existing.code.match(/.{4}/g).join('-');
      let code;
      do code = randomBytes(12).toString('hex').toUpperCase();
      while (matchCode.get(code));
      saveCode.run(owner, code, clock());
      return code.match(/.{4}/g).join('-');
    });
  }

  function isBlocked(first, second) {
    return Boolean(blockedPair.get(first, second, second, first));
  }

  function isFriend(first, second) {
    return !isBlocked(first, second) && findLink.get(...pair(first, second))?.status === 'accepted';
  }

  function friendIds(owner) {
    return findLinks.all(owner, owner).filter(link => link.status === 'accepted').map(link =>
      link.first_owner === owner ? link.second_owner : link.first_owner);
  }

  const publicAccount = owner => profiles.publicAccount(owner);
  const resolveHandle = handle => profiles.resolveHandle(handle);
  const displayAccount = owner => publicAccount(owner)?.nickname ?? 'Estudante';

  function listFriends(owner) {
    return friendIds(owner).flatMap(id => {
      const person = publicAccount(id);
      return person ? [{ id, label: person.nickname, ...person }] : [];
    });
  }

  function summary(owner) {
    const links = findLinks.all(owner, owner);
    const people = rows => rows.flatMap(link => {
      const account = publicAccount(link.first_owner === owner ? link.second_owner : link.first_owner);
      return account ? [{ ...account, changed: link.changed }] : [];
    });
    return {
      code: friendCode(owner),
      friends: people(links.filter(link => link.status === 'accepted')),
      incoming: people(links.filter(link => link.status === 'pending' && link.requester !== owner)),
      outgoing: people(links.filter(link => link.status === 'pending' && link.requester === owner)),
      blocked: findBlocked.all(owner).map(row => publicAccount(row.blocked)).filter(Boolean)
    };
  }

  function request(owner, input) {
    const code = typeof input?.code === 'string' ? input.code.replace(/[\s-]/g, '').toUpperCase() : '';
    if (!/^[0-9A-F]{24}$/.test(code)) fail(400, 'Confira o código de amizade.');
    const invitation = change(() => {
      const other = matchCode.get(code)?.owner;
      if (!other || other === owner || isBlocked(owner, other)) fail(404, 'Código de amizade indisponível.');
      const key = pair(owner, other);
      if (findLink.get(...key)) return null;
      const id = randomUUID();
      addLink.run(...key, owner, id, clock());
      return { other, id };
    });
    if (invitation) notify(invitation.other, { key: 'friend-invite-' + invitation.id, type: 'friend-request',
      title: 'Solicitação de amizade', body: displayAccount(owner) + ' quer adicionar você.', href: '#amigos' });
  }

  function act(owner, target, action, input) {
    const key = pair(owner, target);
    const accepted = change(() => {
      const link = findLink.get(...key);
      if (action === 'block') {
        addBlock.run(owner, target, clock());
        removeLink.run(...key);
      } else if (action === 'unblock') {
        removeBlock.run(owner, target);
      } else if (action === 'report') {
        const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
        if (!reason || [...reason].length > 240 || /\p{Cc}/u.test(reason)) fail(400, 'Descreva o motivo da denúncia em até 240 caracteres.');
        addReport.run(randomUUID(), owner, target, reason, clock());
      } else if (action === 'accept' || action === 'reject') {
        if (action === 'accept' && link?.status === 'accepted' && link.requester !== owner) return null;
        if (!link || link.status !== 'pending' || link.requester === owner || isBlocked(owner, target)) {
          fail(404, 'Solicitação de amizade indisponível.');
        }
        if (action === 'accept') {
          acceptLink.run(clock(), link.id);
          return link.id;
        }
        removeLink.run(...key);
      } else if (action === 'remove') {
        removeLink.run(...key);
      }
      return null;
    });
    if (accepted) notify(target, { key: 'friend-accepted-' + accepted, type: 'friend-accepted',
      title: 'Amizade confirmada', body: displayAccount(owner) + ' aceitou sua solicitação.', href: '#amigos' });
  }

  const memberAction = new RegExp('^/api/friends/(' + handlePattern + ')/(accept|reject|remove|block|unblock|report)$');

  function route({ method, path, account, input, authorization }) {
    if (method === 'GET' && path === '/api/friends/reports') {
      profiles.requireModerator(authorization);
      return { reports: findReports.all().map(({ id, reporter, reported, reason, created }) => ({
        id, reporter: publicAccount(reporter), reported: publicAccount(reported), reason, created
      })) };
    }
    if (!account) fail(401, 'Entre na sua conta para acessar seus amigos.');
    const owner = account.id;
    if (method === 'GET' && path === '/api/friends') return summary(owner);
    if (method !== 'POST') fail(404, 'Página indisponível.');
    if (path === '/api/friends/code/rotate') friendCode(owner, true);
    else if (path === '/api/friends/request') request(owner, input);
    else {
      const match = path.match(memberAction);
      const target = match && resolveHandle(match[1]);
      if (!target || target === owner) fail(404, 'Participante indisponível.');
      act(owner, target, match[2], input);
    }
    return summary(owner);
  }

  return { route, summary, isFriend, areFriends: isFriend, isBlocked, resolveHandle, friendIds, listFriends, publicAccount, displayAccount };
}
