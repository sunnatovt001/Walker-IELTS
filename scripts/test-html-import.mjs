// Uses a disposable demo DB and only synthetic test content.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';

test('HTML assignment validation and student grading', { timeout: 10000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'walker-html-test-'));
  const username = 'html-check';
  const password = 'LocalDemoOnly42';
  Object.assign(process.env, { VERCEL: '0', WALKER_DEMO: '1', WALKER_SECURE_COOKIE: '0',
    WALKER_DATA: directory, WALKER_ADMIN_USERNAME: username, WALKER_ADMIN_PASSWORD: password });
  const { handler } = await import('../server.js');
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  function post(path, data, cookie = '') {
    return fetch(base + '/api/' + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(data) });
  }
  function session(res) {
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  }
  try {
    const admin = session(await post('admin/login', { username, password }));
    const student = session(await post('login', { email: 'student@walker.test', password: 'WalkerDemo2026' }));
    const data = { kind: 'Reading', title: 'Synthetic river exam', level: 'Academic',
      htmlPrompt: 'Read about salmon. 1. What swims upstream? 2. Where do they return?',
      htmlQuestionCount: 2, keys: 'salmon\nrivers | river' };
    const publish = change => post('admin/assignments', { ...data, ...change }, admin);
    assert.equal((await publish({ htmlQuestionCount: 3 })).status, 400);
    assert.equal((await publish({ keys: 'salmon\n' })).status, 400);
    assert.equal((await publish({ kind: 'Listening' })).status, 400);
    const created = await publish({});
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const dashboard = await (await fetch(base + '/api/dashboard', { headers: { Cookie: student } })).json();
    const item = dashboard.assignments.find(entry => entry.id === id);
    assert.equal(item.questions, 2);
    assert(!item.hasPdf);
    assert(!('keys' in item));
    assert.equal((await post('assignments/' + id + '/timer', { action: 'start', mode: 'mock' }, student)).status, 200);
    const submitted = await post('assignments/' + id + '/submit', { answers: ['salmon', 'river'] }, student);
    assert.equal(submitted.status, 201);
    assert.equal((await submitted.json()).raw, 2);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
