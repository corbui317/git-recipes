import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.ts';

test('first signup becomes Admin, second signup without invite is refused', async () => {
  const t = setup();
  const a = t.client();
  const r = await a.post('/api/signup', { name: 'ann', password: 'pw-good-pass1' });
  assert.equal(r.status, 201);
  assert.equal(r.body.role, 'admin');
  const b = t.client();
  const r2 = await b.post('/api/signup', { name: 'bob', password: 'pw-good-pass1' });
  assert.equal(r2.status, 403);
});

test('API calls without a session are refused', async () => {
  const t = setup();
  const r = await t.client().get('/api/me');
  assert.equal(r.status, 401);
});

test('log in and log out', async () => {
  const t = setup();
  await t.client().post('/api/signup', { name: 'ann', password: 'pw-good-pass1' });
  const c = t.client();
  assert.equal((await c.post('/api/login', { name: 'ann', password: 'wrong' })).status, 401);
  assert.equal((await c.post('/api/login', { name: 'ann', password: 'pw-good-pass1' })).status, 200);
  assert.equal((await c.get('/api/me')).body.name, 'ann');
  await c.post('/api/logout');
  assert.equal((await c.get('/api/me')).status, 401);
});

test('serves the browser app', async () => {
  const r = await setup().client().get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /<html/);
});
