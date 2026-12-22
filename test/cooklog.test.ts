import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes } from './helpers.ts';

async function scene() {
  const { t, admin } = await adminClient();
  const cook = await cookClient(t, admin, 'cook');
  const other = await cookClient(t, admin, 'other');
  const { body: { id } } = await cook.post('/api/recipes', pancakes());
  return { admin, cook, other, id };
}

test('every Cook sees entries; each records the Version cooked; no Version is saved', async () => {
  const { cook, other, id } = await scene();
  const { body: { versionId } } = await cook.put(`/api/recipes/${id}`, { content: { ...pancakes(), servings: 6 }, note: 'More' });
  const { body: v1 } = await cook.get(`/api/recipes/${id}/versions`);
  const first = v1[v1.length - 1].id;
  assert.equal((await cook.post(`/api/recipes/${id}/cooklog`, { note: 'Lovely', date: '2026-12-01', versionId: first })).status, 201);
  assert.equal((await other.post(`/api/recipes/${id}/cooklog`, { note: 'Too salty' })).status, 201);
  const log = (await other.get(`/api/recipes/${id}/cooklog`)).body;
  assert.equal(log.length, 2);
  assert.equal(log.find((e: any) => e.cookName === 'cook').versionN, 1);
  assert.equal(log.find((e: any) => e.cookName === 'other').versionN, 2);
  assert.equal(log.find((e: any) => e.cookName === 'other').versionId, versionId);
  assert.equal((await cook.get(`/api/recipes/${id}/versions`)).body.length, 2);
});

test('authors edit and delete their own entries; an Admin deletes any; nobody else', async () => {
  const { admin, cook, other, id } = await scene();
  const { body: { id: e } } = await cook.post(`/api/recipes/${id}/cooklog`, { note: 'Nice' });
  assert.equal((await other.put(`/api/recipes/${id}/cooklog/${e}`, { note: 'x' })).status, 403);
  assert.equal((await other.del(`/api/recipes/${id}/cooklog/${e}`)).status, 403);
  assert.equal((await admin.put(`/api/recipes/${id}/cooklog/${e}`, { note: 'x' })).status, 403);
  assert.equal((await cook.put(`/api/recipes/${id}/cooklog/${e}`, { note: 'Great' })).status, 200);
  assert.equal((await cook.get(`/api/recipes/${id}/cooklog`)).body[0].note, 'Great');
  assert.equal((await admin.del(`/api/recipes/${id}/cooklog/${e}`)).status, 200);
  const { body: { id: e2 } } = await cook.post(`/api/recipes/${id}/cooklog`, { note: 'Again' });
  assert.equal((await cook.del(`/api/recipes/${id}/cooklog/${e2}`)).status, 200);
});

test('bad input is refused', async () => {
  const { cook, id } = await scene();
  assert.equal((await cook.post(`/api/recipes/${id}/cooklog`, { note: ' ' })).status, 400);
  assert.equal((await cook.post(`/api/recipes/${id}/cooklog`, { note: 'x', date: 'yesterday' })).status, 400);
  assert.equal((await cook.post(`/api/recipes/${id}/cooklog`, { note: 'x', versionId: 999 })).status, 404);
});

test('export includes the Cook log and Source but no photo', async () => {
  const { cook, id } = await scene();
  await cook.post(`/api/recipes/${id}/cooklog`, { note: 'Nice', date: '2026-12-01' });
  const { body } = await cook.get(`/api/recipes/${id}/export`);
  assert.deepEqual(body.cookLog.map((e: any) => [e.cook, e.date, e.note]), [['cook', '2026-12-01', 'Nice']]);
  assert.ok('source' in body);
  assert.ok(!JSON.stringify(body).includes('cover'));
});

test('a date that does not exist answers 400', async () => {
  const { cook, id } = await scene();
  const url = `/api/recipes/${id}/cooklog`;
  for (const date of ['2026-02-31', '2026-04-31', '2025-02-29', '2026-13-01'])
    assert.equal((await cook.post(url, { note: 'n', date })).status, 400, date);
  const { body: { id: e } } = await cook.post(url, { note: 'n', date: '2028-02-29' });
  assert.equal((await cook.put(`${url}/${e}`, { note: 'n', date: '2026-02-31' })).status, 400);
});
