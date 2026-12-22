// Activity log API: paging, filters, search, and the label map covering every recorded kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { KINDS, labelOf } from '../src/auditKinds.ts';
import { adminClient, cookClient } from './helpers.ts';

const seed = (t: any, rows: [string, string, string?, string?][]) => {
  const db = (t.app as any).db;
  for (const [at, kind, ip, detail] of rows) db.prepare('INSERT INTO audit (at, kind, ip, detail) VALUES (?,?,?,?)').run(at, kind, ip ?? null, detail ?? null);
};
const recent = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

test('every audit kind recorded in src/ has a label', () => {
  const found = new Set<string>();
  for (const f of readdirSync('src')) for (const m of readFileSync('src/' + f, 'utf8').matchAll(/'((?:auth|admin|token|owner)\.[a-z._]+)'/g)) found.add(m[1]);
  const missing = [...found].filter((k) => !KINDS[k]);
  assert.deepEqual(missing, []);
  assert.equal(labelOf('made.up.kind'), 'made.up.kind');
});

test('paging with before/next returns every entry once, newest first', async () => {
  const { t, admin } = await adminClient();
  seed(t, Array.from({ length: 7 }, (_, i) => [recent(1), 'auth.login.ok', `10.0.0.${i}`]));
  const all = (await admin.get('/api/audit?limit=200')).body;
  const seen: number[] = [];
  let url = '/api/audit?limit=3';
  for (;;) {
    const { body } = await admin.get(url);
    assert.equal(body.total, all.total);
    seen.push(...body.events.map((e: any) => e.id));
    if (body.next === null) break;
    url = `/api/audit?limit=3&before=${body.next}`;
  }
  assert.deepEqual(seen, all.events.map((e: any) => e.id));
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a));
  assert.equal((await admin.get('/api/audit?limit=9999')).status, 200);
});

test('type, cook, from/to and q filters work alone and together; total matches', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  seed(t, [
    ['2020-06-01T10:00:00.000Z', 'admin.role', '1.1.1.1'], ['2020-06-02T23:59:00.000Z', 'token.write', '2.2.2.2', '{"path":"/api/x"}'],
    ['2020-06-03T00:00:00.000Z', 'auth.login.fail', '3.3.3.3'], [recent(0), 'auth.login.fail', '100%_x'], [recent(0), 'auth.login.fail', '100abx'],
  ]);
  // The seed is older than 90 days; the next write prunes, so insert after a write and query without it.
  const get = async (qs: string) => (await admin.get('/api/audit?limit=200&' + qs)).body;
  const adm = await get('type=admin');
  assert.ok(adm.total > 0 && adm.events.every((e: any) => e.type === 'admin'));
  const b = await get(`cook=${bob.id}`);
  assert.ok(b.events.length > 0 && b.events.every((e: any) => e.actorId === bob.id || e.targetId === bob.id));
  assert.equal(b.total, b.events.length);
  assert.equal((await get('q=100%25_x')).total, 1);
  assert.equal((await get('q=Failed%20sign')).events.every((e: any) => e.kind === 'auth.login.fail'), true);
  assert.equal((await get('q=bob')).events.length > 0, true);
  assert.equal((await admin.get('/api/audit?q=' + 'x'.repeat(101))).status, 400);
  assert.equal((await admin.get('/api/audit?type=nope')).status, 400);
  assert.deepEqual((await get('from=2020-06-01&to=2020-06-02&type=token')).events.map((e: any) => e.kind), ['token.write']);
  assert.equal((await get('from=2020-06-02&to=2020-06-02')).total, 1);
  // An ISO time bounds exactly (the page sends the viewer's local midnight); `to` is exclusive.
  assert.equal((await get('from=2020-06-02T23:00:00.000Z&to=2020-06-03T00:00:00.000Z')).total, 1);
  for (const bad of ['to=2020-13-45', 'from=yesterday', 'cook=abc', 'before=1.5', 'limit=-1'])
    assert.equal((await admin.get('/api/audit?' + bad)).status, 400, bad);
});

test('Cooks get 403 on the log', async () => {
  const { t, admin } = await adminClient();
  const dan = await cookClient(t, admin, 'dan');
  assert.equal((await dan.get('/api/audit?limit=5')).status, 403);
});
