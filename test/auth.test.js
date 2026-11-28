import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server.js';

function browser(base) {
  const cookies = new Map();
  const cookie = () => [...cookies].map(([name, value]) => name + '=' + value).join('; ');
  async function request(path, payload) {
    const headers = { cookie: cookie() };
    const options = { headers };
    if (payload !== undefined) {
      options.method = 'POST';
      options.body = JSON.stringify(payload);
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(base + '/api/' + path, options);
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const separator = pair.indexOf('=');
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return { status: response.status, body: await response.json() };
  }
  return { request, cookie };
}

test('cadastro, login e saída preservam o histórico da conta e isolam navegadores', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'notch-conta-'));
  let server;
  try {
    server = await createApp({ directory });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const a = browser(base);
    const b = browser(base);
    const credentials = { email: 'ana@example.test', password: 'senha-com-boa-extensao' };
    const user = { email: credentials.email, name: 'Ana Luz' };

    assert.deepEqual(await a.request('auth/session'), { status: 200, body: { user: null } });
    const guestCatalog = (await a.request('catalog')).body;
    const official = guestCatalog.exams.find(exam => exam.official && exam.meta.day === 2);
    const guestAttempt = (await a.request('exams/' + official.id + '/start', { language: '' })).body;
    assert.ok(guestAttempt.id);

    const signup = await a.request('auth/register', { ...credentials, name: user.name, email: 'ANA@example.test' });
    assert.ok([200, 201].includes(signup.status));
    assert.deepEqual(signup.body, { user });
    assert.deepEqual((await a.request('auth/session')).body, { user });
    assert.equal((await a.request('catalog')).body.attempts[0].id, guestAttempt.id);
    assert.equal((await b.request('attempts/' + guestAttempt.id)).status, 404);

    assert.equal((await b.request('auth/login', { ...credentials, password: 'senha-incorreta' })).status, 401);
    assert.equal((await b.request('auth/register', { ...credentials, name: user.name })).status, 409);
    const login = await b.request('auth/login', credentials);
    assert.equal(login.status, 200);
    assert.deepEqual(login.body, { user });
    assert.equal((await b.request('attempts/' + guestAttempt.id)).status, 200);

    const oldCookie = a.cookie();
    assert.deepEqual((await a.request('auth/logout', {})).body, { user: null });
    assert.equal((await a.request('attempts/' + guestAttempt.id)).status, 404);
    const stale = await fetch(base + '/api/auth/session', { headers: { cookie: oldCookie } });
    assert.deepEqual(await stale.json(), { user: null });
    assert.deepEqual((await b.request('auth/session')).body, { user });
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
