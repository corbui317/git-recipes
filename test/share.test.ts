import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminClient, cookClient, jpeg, pancakes } from './helpers.ts';

test('a Share link shows only the latest Main line recipe, without an account, until it is turned off', async () => {
  const { t, admin } = await adminClient();
  const amy = await cookClient(t, admin, 'amy'), guest = t.client();
  const { body: { id } } = await amy.post('/api/recipes', pancakes());
  await amy.putImage(`/api/recipes/${id}/cover`, jpeg());
  assert.equal((await amy.get(`/api/recipes/${id}`)).body.shareToken, null);

  const made = await amy.post(`/api/recipes/${id}/share`);
  assert.equal(made.status, 201);
  const { token } = made.body;
  assert.deepEqual((await amy.post(`/api/recipes/${id}/share`)).body, { token }); // the same link again
  await amy.put(`/api/recipes/${id}`, { content: { ...pancakes(), title: 'Better pancakes' }, note: 'x' });
  await amy.post(`/api/recipes/${id}/branches`, { name: 'secret branch' });

  const seen = await guest.get(`/api/shared/${token}`);
  assert.equal(seen.status, 200);
  assert.deepEqual(Object.keys(seen.body).sort(), ['content', 'coverAt', 'source']);
  assert.equal(seen.body.content.title, 'Better pancakes');
  assert.doesNotMatch(JSON.stringify(seen.body), /amy|secret/);
  assert.equal((await guest.get(`/api/shared/${token}/cover`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await guest.get(`/api/recipes/${id}`)).status, 401);

  assert.equal((await amy.del(`/api/recipes/${id}/share`)).status, 200);
  assert.equal((await guest.get(`/api/shared/${token}`)).status, 404);
  assert.equal((await guest.get(`/api/shared/${token}/cover`)).status, 404);
  assert.notEqual((await amy.post(`/api/recipes/${id}/share`)).body.token, token);
});

test('only the Owner or an Admin turns a link on or off; a Fork starts without one and API tokens never see it', async () => {
  const { t, admin } = await adminClient();
  const amy = await cookClient(t, admin, 'amy'), bob = await cookClient(t, admin, 'bob');
  const { body: { id } } = await amy.post('/api/recipes', pancakes());
  await amy.put(`/api/recipes/${id}/contributors/${(bob as any).id}`);
  assert.equal((await bob.post(`/api/recipes/${id}/share`)).status, 403);
  const { token } = (await admin.post(`/api/recipes/${id}/share`)).body;
  assert.equal((await bob.del(`/api/recipes/${id}/share`)).status, 403);
  assert.equal((await bob.get(`/api/recipes/${id}`)).body.shareToken, token);
  const fork = (await bob.post(`/api/recipes/${id}/fork`)).body.id;
  assert.equal((await bob.get(`/api/recipes/${fork}`)).body.shareToken, null);

  const api = (await bob.post('/api/tokens', { name: 's', scopes: { recipes: 'change' } })).body.token;
  const viaToken = (method: string, path: string) => t.app.fetch(new Request('http://test/api/token' + path, { method, headers: { authorization: `Bearer ${api}`, 'content-type': 'application/json' } }));
  assert.equal('shareToken' in await (await viaToken('GET', `/recipes/${id}`)).json(), false);
  assert.equal((await viaToken('POST', `/recipes/${fork}/share`)).status, 403);

  await amy.del(`/api/recipes/${id}`);
  assert.equal((await t.client().get(`/api/shared/${token}`)).status, 404);
});
