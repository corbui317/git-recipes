import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, adminClient, pancakes } from './helpers.ts';

// Everything a token can reach, asked over HTTP so it holds however the rules are written.
// Each line: the request, then the single accesses that let it through ("any" = whatever the token holds).
const REACH = `
GET /api/me any
GET /api/categories recipes:see recipes:change
POST /api/recipes recipes:change
GET /api/recipes recipes:see recipes:change
GET /api/recipes/1 recipes:see recipes:change
PUT /api/recipes/1 recipes:change
GET /api/recipes/1/versions recipes:see recipes:change
GET /api/recipes/1/tree recipes:see recipes:change
GET /api/recipes/1/versions/1 recipes:see recipes:change
POST /api/recipes/1/restore recipes:change
GET /api/recipes/1/compare recipes:see recipes:change
POST /api/recipes/1/branches recipes:change
GET /api/recipes/1/branches/1/merge recipes:see recipes:change
POST /api/recipes/1/branches/1/merge recipes:change
POST /api/recipes/1/fork recipes:change
GET /api/recipes/1/pull recipes:see recipes:change
POST /api/recipes/1/pull recipes:change
PUT /api/recipes/1/labels recipes:change
GET /api/recipes/1/export recipes:see recipes:change
GET /api/recipes/1/cover recipes:see recipes:change
PUT /api/recipes/1/cover recipes:change
PUT /api/recipes/1/favourite favourites:change
DELETE /api/recipes/1/favourite favourites:change
GET /api/recipes/1/cooklog cooklog:see cooklog:change
POST /api/recipes/1/cooklog cooklog:change
PUT /api/recipes/1/cooklog/1 cooklog:change
DELETE /api/recipes/1/cooklog/1 cooklog:change
GET /api/shopping shopping:see shopping:change
POST /api/shopping/recipes shopping:change
DELETE /api/shopping/recipes/1 shopping:change
POST /api/shopping/items shopping:change
PATCH /api/shopping/lines/1 shopping:change
DELETE /api/shopping/ticked shopping:change
POST /api/import recipes:change
GET /api/recipes?favourites=1 favourites:see favourites:change
`.trim().split('\n');

const AREAS = ['recipes', 'cooklog', 'shopping', 'favourites'];
const ACCESS = AREAS.flatMap((a) => [`${a}:see`, `${a}:change`]);

test('what a token can reach: every method, path, area and level', async () => {
  const { t, admin } = await adminClient(setup());
  await admin.post('/api/recipes', pancakes());
  const tokens: [string, string][] = [];
  for (const access of ACCESS) {
    const [area, level] = access.split(':');
    tokens.push([access, (await admin.post('/api/tokens', { name: access, scopes: { [area]: level } })).body.token]);
  }
  const paths = t.app.routes.map((r) => [r[0], r[1].source.replace(/\\\//g, '/').replace(/^\^|\$$/g, '').replace(/\([^)]*\)/g, '1')]);
  paths.push(['GET', '/api/recipes?favourites=1']);

  const found: string[] = [];
  for (const [method, path] of paths) {
    const through: string[] = [];
    for (const [access, token] of tokens) {
      const res = await t.app.fetch(new Request('http://test' + path.replace('/api/', '/api/token/'), {
        method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      }));
      const error = res.status === 403 ? ((await res.json()) as any).error : '';
      if (!/^(this token needs|tokens cannot)/.test(error)) through.push(access);
    }
    if (through.length) found.push(`${method} ${path} ${through.length === ACCESS.length ? 'any' : through.join(' ')}`);
  }
  assert.deepEqual(found.sort(), [...REACH].sort());
});
