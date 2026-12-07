import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, pancakes, jpeg } from './helpers.ts';

const mk = async () => {
  const { t, admin } = await adminClient();
  const cook = await cookClient(t, admin, 'cook');
  const { body: { id } } = await cook.post('/api/recipes', pancakes());
  return { t, admin, cook, id };
};

test('a Cook can set, read, replace and remove a Cover photo without saving a Version', async () => {
  const { cook, id } = await mk();
  assert.equal((await cook.get(`/api/recipes/${id}/cover`)).status, 404);
  assert.equal((await cook.putImage(`/api/recipes/${id}/cover`, jpeg())).status, 200);
  const before = (await cook.get(`/api/recipes/${id}`)).body;
  assert.ok(before.coverAt);
  assert.equal((await cook.get(`/api/recipes/${id}/cover`)).status, 200);
  assert.equal((await cook.get(`/api/recipes/${id}/versions`)).body.length, 1);
  assert.equal((await cook.putImage(`/api/recipes/${id}/cover`, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), 'image/png')).status, 200);
  assert.equal((await cook.del(`/api/recipes/${id}/cover`)).status, 200);
  assert.equal((await cook.get(`/api/recipes/${id}`)).body.coverAt, null);
});

test('only people who can edit the Recipe set its Cover photo', async () => {
  const { t, admin, id } = await mk();
  const other = await cookClient(t, admin, 'other');
  assert.equal((await other.putImage(`/api/recipes/${id}/cover`, jpeg())).status, 403);
  assert.equal((await admin.putImage(`/api/recipes/${id}/cover`, jpeg())).status, 200);
});

test('non-images and oversized photos are refused', async () => {
  const { cook, id } = await mk();
  assert.equal((await cook.putImage(`/api/recipes/${id}/cover`, new TextEncoder().encode('<script>'))).status, 400);
  assert.equal((await cook.putImage(`/api/recipes/${id}/cover`, jpeg(5_000_001))).status, 413);
});

test('a Fork copies the Cover photo once and does not follow later changes', async () => {
  const { t, admin, cook, id } = await mk();
  await cook.putImage(`/api/recipes/${id}/cover`, jpeg());
  const { body: { id: fork } } = await admin.post(`/api/recipes/${id}/fork`);
  assert.ok((await admin.get(`/api/recipes/${fork}`)).body.coverAt);
  await cook.del(`/api/recipes/${id}/cover`);
  assert.ok((await admin.get(`/api/recipes/${fork}`)).body.coverAt);
  assert.equal((await admin.get(`/api/recipes/${fork}/cover`)).status, 200);
});

test('deleting a Recipe deletes its photo', async () => {
  const { cook, id } = await mk();
  await cook.putImage(`/api/recipes/${id}/cover`, jpeg());
  await cook.del(`/api/recipes/${id}`);
  assert.equal((await cook.get(`/api/recipes/${id}/cover`)).status, 404);
});

test('Recipe list carries what a card needs', async () => {
  const { cook, id } = await mk();
  await cook.putImage(`/api/recipes/${id}/cover`, jpeg());
  const [card] = (await cook.get('/api/recipes')).body;
  assert.equal(card.ownerName, 'cook');
  assert.equal(card.totalMinutes, 25);
  assert.ok(card.coverAt);
});
