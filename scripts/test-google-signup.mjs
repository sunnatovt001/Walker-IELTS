import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import * as oauth from '../oauth.js';

test('Google creates an independent student once, without changing existing logins', { timeout: 15000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'walker-google-test-'));
  Object.assign(process.env, { VERCEL: '0', WALKER_DEMO: '0', WALKER_SECURE_COOKIE: '0',
    WALKER_DATA: directory, WALKER_TEACHER_EMAIL: 'teacher@gmail.com',
    WALKER_TEACHER_PASSWORD: 'LocalTestTeacher42', WALKER_PUBLIC_ORIGIN: 'http://localhost',
    GOOGLE_CLIENT_ID: 'local-google', GOOGLE_CLIENT_SECRET: 'not-a-real-secret',
    TELEGRAM_CLIENT_ID: 'local-telegram', TELEGRAM_CLIENT_SECRET: 'not-a-real-secret' });
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const identities = {
    student: { subject: 'student-subject', email: 'student@gmail.com' },
    teacher: { subject: 'teacher-subject', email: 'teacher@gmail.com' },
    untrusted: { subject: 'untrusted-subject', email: '' }
  };
  t.mock.module('../oauth.js', { exports: { ...oauth,
    verifiedIdentity: async (provider, code) => {
      if (!identities[code]) throw new Error('Mock exchange refused');
      return provider.name === 'google' ? identities[code] : { subject: 'telegram-subject', email: '' };
    }
  } });
  const { handler } = await import('../server.js');
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = (path, options) => fetch(base + path, { redirect: 'manual', ...options });
  const cookie = (response, name) => response.headers.getSetCookie()
    .find(value => value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0];
  async function signIn(code, provider = 'google') {
    const prefix = '/api/oauth/' + provider;
    const start = await req(prefix + '/start');
    assert.equal(start.status, 303);
    const address = new URL(start.headers.get('location'));
    assert.equal(address.searchParams.get('code_challenge_method'), 'S256');
    const query = new URLSearchParams({ code, state: address.searchParams.get('state') });
    const callback = await req(prefix + '/callback?' + query, { headers: { Cookie: cookie(start, 'walker_oauth') } });
    assert.equal(callback.status, 303);
    return callback;
  }
  async function getUser(callback) {
    const session = cookie(callback, 'walker');
    assert.ok(session);
    const info = await req('/api/session', { headers: { Cookie: session } });
    return (await info.json()).user;
  }
  const first = await signIn('student');
  assert.equal(first.headers.get('location'), '/dashboard');
  const user = await getUser(first);
  assert.equal(user.role, 'student');
  assert.equal(user.teacher, null);
  assert.equal((await getUser(await signIn('student'))).id, user.id);
  const dashboard = await req('/api/dashboard', { headers: { Cookie: cookie(first, 'walker') } });
  assert.equal(dashboard.status, 200);
  const wrongInvite = await req('/api/join-class', { method: 'POST', headers: {
    Cookie: cookie(first, 'walker'), 'Content-Type': 'application/json'
  }, body: JSON.stringify({ code: 'AAAAAAAAAAAAAAAAAAAAAAAA' }) });
  assert.equal(wrongInvite.status, 400);
  assert.equal((await getUser(await signIn('teacher'))).role, 'teacher');
  for (const callback of [await signIn('untrusted'), await signIn('student', 'telegram'), await signIn('invalid')]) {
    assert.equal(cookie(callback, 'walker'), undefined);
    assert.match(callback.headers.get('location'), /^\/login\?/);
  }
});
