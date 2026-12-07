import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

test('Favourites are private and filter the list', async () => {
  const { t, admin } = await adminClient();
  const cook = await cookClient(t, admin, 'cook');
  const { body: { id: a } } = await admin.post('/api/recipes', pancakes());
  const { body: { id: b } } = await admin.post('/api/recipes', { ...pancakes(), title: 'Waffles' });
  assert.equal((await cook.put(`/api/recipes/${a}/favourite`)).status, 200);
  const ids = async (c: any, qs = '') => (await c.get('/api/recipes' + qs)).body.filter((r: any) => qs ? true : r.favourite).map((r: any) => r.id);
  assert.deepEqual(await ids(cook, '?favourites=1'), [a]);
  assert.deepEqual(await ids(admin, '?favourites=1'), []);
  assert.equal((await admin.get(`/api/recipes/${a}`)).body.favourite, false);
  assert.equal((await cook.get(`/api/recipes/${a}`)).body.favourite, true);
  await cook.del(`/api/recipes/${a}/favourite`);
  assert.deepEqual(await ids(cook, '?favourites=1'), []);
  assert.equal(b > a, true);
});

test('one search box finds titles and Ingredients', async () => {
  const { admin } = await adminClient();
  await admin.post('/api/recipes', pancakes());
  const n = async (q: string) => (await admin.get('/api/recipes?q=' + q)).body.length;
  assert.equal(await n('pancake'), 1);
  assert.equal(await n('butter'), 1);
  assert.equal(await n('zzz'), 0);
});
