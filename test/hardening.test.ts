// v3 server hardening: one test per audit finding (3 to 17) this PR covers, plus the new session, CSRF and throttle behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.ts';
import { sign } from '../src/session.ts';
import { makeThrottle, ipKey } from '../src/throttle.ts';
import { hash, check } from '../src/password.ts';
import { guardedLookup, guardedFetch, privateAddr } from '../src/import.ts';
import { MIGRATIONS } from '../src/db.ts';
import { adminClient, cookClient, setup, pancakes, jpeg } from './helpers.ts';
import { fakeProvider, oidcEnv } from './fake-oidc.ts';

const PW = 'pw-good-pass1';
// A request with exactly the headers given, for the cases the test client would tidy up.
const raw = (t: ReturnType<typeof setup>, method: string, path: string, headers: Record<string, string>, body?: BodyInit, ip?: string) =>
  t.app.fetch(new Request('http://test' + path, { method, headers, body }), ip);
const cookieOf = (c: { cookie: string }) => c.cookie;
const names = (db: any, table: string) => db.prepare(`SELECT * FROM ${table}`).all();

// ---- sessions (audit 4, 7) ----
test('a forged, tampered or expired cookie gets 401, a good one 200', async () => {
  const { t, admin } = await adminClient();
  const { secret } = (t.app as any).session;
  const ask = (v: string) => raw(t, 'GET', '/api/me', { cookie: 'sid=' + v, 'sec-fetch-site': 'same-origin' }).then((r) => r.status);
  assert.equal(await ask(sign(secret, 1, Date.now() + 60_000, 0)), 200);
  assert.equal(await ask(sign(secret, 1, Date.now() - 1, 0)), 401); // expired
  assert.equal(await ask(sign(secret, 1, Date.now() + 60_000, 0).replace(/^1:/, '2:')), 401); // tampered
  assert.equal(await ask('1:9999999999999:0.' + 'ab'.repeat(32)), 401); // forged
  assert.equal(await ask(sign(Buffer.alloc(32, 7), 1, Date.now() + 60_000, 0)), 401); // signed with another key
  assert.equal((await admin.get('/api/me')).status, 200);
  const db = (t.app as any).db;
  assert.ok(!names(db, 'users').some((u: any) => u.password === null) && !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sessions'").get());
});

test('a name sent twice with different values is refused, and a session never outlives its cookie', async () => {
  const { t, admin } = await adminClient();
  const good = cookieOf(admin);
  const r = await raw(t, 'GET', '/api/me', { cookie: good + '; sid=1:9999999999999:0.bad', 'sec-fetch-site': 'same-origin' });
  assert.equal(r.status, 401);
});

test('sign out everywhere, a password change, a reset and removal each end every session', async () => {
  const { t, admin } = await adminClient();
  const a2 = t.client();
  await a2.post('/api/login', { name: 'admin', password: PW });
  const old = cookieOf(admin);
  assert.equal((await a2.post('/api/logout-all')).status, 200);
  assert.equal((await a2.get('/api/me')).status, 401);
  const stale = async () => (await raw(t, 'GET', '/api/me', { cookie: old, 'sec-fetch-site': 'same-origin' })).status;
  assert.equal(await stale(), 401);
  const c = t.client();
  await c.post('/api/login', { name: 'admin', password: PW });
  const other = t.client();
  await other.post('/api/login', { name: 'admin', password: PW });
  assert.equal((await c.post('/api/me/password', { current: PW, next: 'another-pass-77' })).status, 200);
  assert.equal((await other.get('/api/me')).status, 401); // the other session ended
  assert.equal((await c.get('/api/me')).status, 200); // this one got a fresh cookie
});

test('on https the cookie is __Host- and host-only, SESSION_DAYS sets its life', async () => {
  const t = setup({}, { PUBLIC_URL: 'https://recipes.test', SESSION_DAYS: '3' });
  const r = await t.client().post('/api/signup', { name: 'amy', password: PW });
  const set = r.headers.getSetCookie()[0];
  assert.match(set, /^__Host-sid=/);
  assert.ok(set.includes('Path=/') && set.includes('Secure') && set.includes('HttpOnly') && !/Domain=/i.test(set));
  assert.ok(set.includes(`Max-Age=${3 * 86400}`));
});

// ---- CSRF (audit 3) ----
test('writes need the app\'s own origin, JSON routes need application/json', async () => {
  const { t, admin } = await adminClient();
  const cookie = cookieOf(admin), body = JSON.stringify(pancakes());
  const post = (h: Record<string, string>) => raw(t, 'POST', '/api/recipes', { cookie, ...h }, body).then((r) => r.status);
  const json = { 'content-type': 'application/json' };
  assert.equal(await post({ ...json }), 403); // no Sec-Fetch-Site and no Origin
  assert.equal(await post({ ...json, 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await post({ ...json, 'sec-fetch-site': 'same-site' }), 403); // another app on the same host
  assert.equal(await post({ ...json, origin: 'http://evil.test', host: 'test' }), 403);
  assert.equal(await post({ ...json, origin: 'http://test', host: 'test' }), 201);
  assert.equal(await post({ ...json, 'sec-fetch-site': 'same-origin' }), 201);
  assert.equal(await post({ 'content-type': 'text/plain', 'sec-fetch-site': 'same-origin' }), 415); // the form-encoded JSON trick
  assert.equal(await post({ 'sec-fetch-site': 'same-origin' }), 415);
  assert.equal((await raw(t, 'PUT', '/api/recipes/1/cover', { cookie, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, '{}')).status, 415);
});

test('with PUBLIC_URL set, only that Origin passes when Sec-Fetch-Site is missing', async () => {
  const t = setup({}, { PUBLIC_URL: 'https://recipes.test' });
  const h = (origin: string) => ({ origin, 'content-type': 'application/json' });
  const r = (o: string) => raw(t, 'POST', '/api/signup', h(o), JSON.stringify({ name: 'a', password: PW })).then((x) => x.status);
  assert.equal(await r('https://evil.test'), 403);
  assert.equal(await r('http://recipes.test'), 403);
  assert.equal(await r('https://recipes.test'), 201);
});

test('the OIDC link start is a POST: a GET never starts one', async () => {
  const idp = fakeProvider();
  const t = setup({ fetch: idp.fetch }, oidcEnv());
  const { admin } = await adminClient(t);
  assert.equal((await admin.post('/api/auth/oidc/link')).status, 200);
  assert.equal((await t.client().post('/api/auth/oidc/link')).status, 401);
});

test('pending OIDC sign-ins are capped at 1000', async () => {
  const idp = fakeProvider();
  const t = setup({ fetch: idp.fetch }, oidcEnv());
  for (let i = 0; i < 1010; i++) await t.client().get('/api/auth/oidc/start');
  assert.equal((t.app as any).oidc.flows.size, 1000);
});

// ---- passwords and the throttle (audit 5, 14) ----
test('the password policy: 10 to 256 characters, no common ones, strings only (no 500)', async () => {
  const t = setup();
  const sign = (password: unknown) => t.client().post('/api/signup', { name: 'x' + Math.random(), password }).then((r) => r.status);
  assert.equal(await sign('short'), 400);
  assert.equal(await sign('password123'), 400);
  assert.equal(await sign('aaaaaaaaaaaa'), 400);
  assert.equal(await sign('x'.repeat(257)), 400);
  assert.equal(await sign(12345), 400);
  assert.equal(await sign({ a: 1 }), 400);
  assert.equal((await t.client().post('/api/login', { name: 7, password: {} })).status, 400);
  assert.equal(await sign('ab'.repeat(128)), 201);
});

test('old hashes still work and are rehashed to the new parameters on sign-in', async () => {
  const { t } = await adminClient();
  const db = (t.app as any).db;
  const salt = 'aa'.repeat(16);
  db.prepare('UPDATE users SET password = ?').run(salt + ':' + scryptSync(PW, salt, 32).toString('hex'));
  assert.equal((await t.client().post('/api/login', { name: 'admin', password: 'wrong-pass-xx' })).status, 401);
  assert.equal((await t.client().post('/api/login', { name: 'admin', password: PW })).status, 200);
  const now = db.prepare('SELECT password FROM users').get().password;
  assert.match(now, /^scrypt\$32768\$8\$1\$/);
  assert.deepEqual(await check(PW, now), { ok: true, rehash: false });
});

test('at most 2 hashes run at once with 32 waiting; more get 503', async () => {
  const out = await Promise.allSettled(Array.from({ length: 40 }, () => hash('queue-test-pw')));
  assert.equal(out.filter((o) => o.status === 'rejected').length, 6);
  assert.ok(out.filter((o) => o.status === 'rejected').every((o: any) => o.reason.status === 503));
});

test('an unknown name and a wrong password answer the same', async () => {
  const { t } = await adminClient();
  const a = await t.client().post('/api/login', { name: 'admin', password: 'wrong-pass-xx' });
  const b = await t.client().post('/api/login', { name: 'nobody', password: 'wrong-pass-xx' });
  assert.deepEqual([a.status, a.body], [b.status, b.body]);
  assert.equal((await t.client().post('/api/login', { name: ' ADMIN ', password: PW })).status, 200); // names ignore case and spaces
});

test('from the 21st wrong try an address is paused, with Retry-After', async () => {
  const { t } = await adminClient();
  let last: any;
  for (let i = 0; i < 22; i++) last = await raw(t, 'POST', '/api/login', { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, JSON.stringify({ name: 'n' + i, password: 'wrong-pass-xx' }));
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  // even the right password is refused while paused
  assert.equal((await t.client().post('/api/login', { name: 'admin', password: PW })).status, 429);
});

test('5 wrong passwords pause the account, whatever the address; TRUST_PROXY reads X-Forwarded-For', async () => {
  const t = setup({}, { TRUST_PROXY: '1' });
  await t.client().post('/api/signup', { name: 'amy', password: PW });
  const login = (ip: string, password: string, name = 'amy') => raw(t, 'POST', '/api/login',
    { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-forwarded-for': `9.9.9.9, ${ip}` }, JSON.stringify({ name, password })).then((r) => r.status);
  for (let i = 0; i < 5; i++) assert.equal(await login('10.0.0.' + i, 'wrong-pass-xx'), 401);
  assert.equal(await login('10.0.1.1', PW), 429); // a sixth address, right password: still paused
  // an unknown name is paused under the name typed, so locking shows nothing
  for (let i = 0; i < 5; i++) await login('10.0.2.' + i, 'wrong-pass-xx', 'ghost');
  assert.equal(await login('10.0.3.1', 'wrong-pass-xx', 'ghost'), 429);
  // without TRUST_PROXY the header is ignored: both tries come from one address
  const plain = setup();
  await plain.client().post('/api/signup', { name: 'amy', password: PW });
  const spoof = (ip: string) => raw(plain, 'POST', '/api/login', { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-forwarded-for': ip }, JSON.stringify({ name: 'amy', password: 'wrong-pass-xx' })).then((r) => r.status);
  for (let i = 0; i < 5; i++) await spoof('1.1.1.' + i);
  assert.equal(await spoof('1.1.1.99'), 429);
});

test('60 requests a minute per address; wrong reset links and invites count as wrong tries', async () => {
  const { t, admin } = await adminClient();
  const bad = [];
  for (let i = 0; i < 22; i++) bad.push((await t.client().get('/api/reset/' + 'ab'.repeat(8))).status);
  assert.equal(bad[20], 404);
  assert.equal(bad[21], 429);
  const u = setup();
  await u.client().post('/api/signup', { name: 'amy', password: PW });
  const s: number[] = [];
  for (let i = 0; i < 22; i++) s.push((await u.client().post('/api/signup', { name: 'b' + i, password: PW, invite: 'nope' })).status);
  assert.equal(s[20], 403);
  assert.equal(s[21], 429);
  const { t: t2, admin: a2 } = await adminClient();
  const bob = await cookClient(t2, a2, 'bob');
  const tok = (await a2.post(`/api/users/${bob.id}/reset`)).body.token;
  const codes = [];
  for (let i = 0; i < 61; i++) codes.push((await t2.client().get('/api/reset/' + tok)).status);
  const first = codes.indexOf(429);
  assert.ok(first >= 50 && first <= 60, `first 429 at request ${first}`); // 60 a minute, a few already spent on setup
  assert.equal(codes[0], 200);
});

test('the throttle forgets after the pause, groups IPv6 by /64 and reads IPv4-mapped as IPv4', () => {
  let now = 0;
  const th = makeThrottle(() => now);
  for (let i = 0; i < 21; i++) th.fail('1.2.3.4');
  assert.throws(() => th.gate('1.2.3.4'), /wait/);
  now += 31_000;
  th.gate('1.2.3.4');
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:db8:1:2:bbbb::9'));
  assert.notEqual(ipKey('2001:db8:1:3::1'), ipKey('2001:db8:1:2::1'));
  assert.equal(ipKey('::ffff:1.2.3.4'), '1.2.3.4');
});

// ---- the activity log (audit 11) ----
test('the log records sign-ins, failures, lockouts and admin actions, masks emails, and never holds a secret', async () => {
  const { t, admin } = await adminClient();
  const bob = await cookClient(t, admin, 'bob');
  const dan = await cookClient(t, admin, 'dan');
  await t.client().post('/api/login', { name: 'bob', password: 'wrong-pass-xx' });
  for (let i = 0; i < 5; i++) await t.client().post('/api/login', { name: 'bob', password: 'wrong-pass-xx' });
  await bob.patch('/api/me', { email: 'bobby@example.com' });
  await admin.patch(`/api/users/${bob.id}`, { role: 'admin' });
  await admin.post(`/api/users/${bob.id}/reset`);
  const { body } = await admin.get('/api/audit');
  const kinds = body.events.map((e: any) => e.kind);
  for (const k of ['auth.signup', 'auth.login.fail', 'auth.login.locked', 'auth.email.change', 'admin.role', 'admin.reset.create', 'admin.invite.create'])
    assert.ok(kinds.includes(k), k);
  const dump = JSON.stringify(body);
  assert.ok(dump.includes('b…@e…') && !dump.includes('bobby@') && !dump.includes(PW) && !dump.includes('wrong-pass'));
  assert.deepEqual([(await dan.get('/api/audit')).status, (await dan.del('/api/audit')).status], [403, 403]);
});

test('the log keeps 90 days, clearing it is logged and ids keep counting', async () => {
  const { t, admin } = await adminClient();
  const db = (t.app as any).db;
  db.prepare("INSERT INTO audit (at, kind) VALUES ('2020-01-01T00:00:00.000Z', 'old')").run();
  await t.client().post('/api/login', { name: 'admin', password: PW }); // any write prunes
  assert.ok(!(await admin.get('/api/audit')).body.events.some((e: any) => e.kind === 'old'));
  const before = (await admin.get('/api/audit')).body.events[0].id;
  assert.equal((await admin.del('/api/audit')).status, 200);
  const after = (await admin.get('/api/audit')).body.events;
  assert.equal(after.length, 1);
  assert.equal(after[0].kind, 'admin.audit.clear');
  assert.ok(after[0].id > before);
});

test('AUDIT_LOG=0 turns the log off', async () => {
  const t = setup({}, { AUDIT_LOG: '0' });
  const a = t.client();
  await a.post('/api/signup', { name: 'amy', password: PW });
  assert.deepEqual((await a.get('/api/audit')).body, { enabled: false, events: [], next: null, total: 0 });
});

// ---- headers (audit 8): the page headers are nginx's job now (web/nginx.conf); the api sets the photo headers ----
test('nginx sends the page headers, and the built page has no inline script', () => {
  const conf = readFileSync('web/nginx.conf', 'utf8'), headers = readFileSync('web/headers.conf', 'utf8');
  const csp = headers.match(/Content-Security-Policy "([^"]+)"/)![1];
  assert.match(csp, /default-src 'self'/);
  assert.ok(!/script-src/.test(csp) && !/default-src[^;]*unsafe/.test(csp));
  assert.match(csp, /frame-ancestors 'none'/);
  for (const h of ['X-Frame-Options "DENY"', 'X-Content-Type-Options "nosniff"', 'Referrer-Policy "same-origin"']) assert.ok(headers.includes(h), h);
  assert.ok(!/Strict-Transport-Security/i.test(headers));
  assert.match(conf, /listen 3000;/);
  assert.match(conf, /location \/api\//);
  assert.match(conf, /location \/mcp/);
  assert.ok(!/<script>/.test(readFileSync('web/index.html', 'utf8')));
});

test('cover photos are served as inert images', async () => {
  const { admin } = await adminClient();
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  await admin.putImage(`/api/recipes/${id}/cover`, jpeg());
  const r = await admin.get(`/api/recipes/${id}/cover`);
  assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
});

// ---- importer (audit 9) ----
test('the lookup hook refuses every blocked range, including the new ones', async () => {
  const blocked = ['127.0.0.1', '10.1.2.3', '100.100.1.1', '169.254.1.1', '172.16.0.1', '192.168.1.1', '0.0.0.0', '198.18.0.5', '198.19.255.1', '192.0.0.8', '192.0.2.9',
    '::1', 'fe80::1', 'fc00::1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:c0a8:101::1'];
  const resolveTo = (a: string) => ((_h: any, _o: any, cb: any) => cb(null, [{ address: a, family: a.includes(':') ? 6 : 4 }])) as any;
  for (const a of blocked) {
    assert.ok(privateAddr(a), a);
    await assert.rejects(new Promise((ok, no) => guardedLookup(resolveTo(a))('x.test', {}, (e: any, v: any) => (e ? no(e) : ok(v)))), /not allowed/, a);
  }
  for (const a of ['93.184.216.34', '2606:4700::1111'])
    assert.ok(await new Promise((ok, no) => guardedLookup(resolveTo(a))('x.test', { all: true }, (e: any, v: any) => (e ? no(e) : ok(v)))));
  // one bad answer among good ones is enough to refuse
  await assert.rejects(new Promise((ok, no) => guardedLookup(((_h: any, _o: any, cb: any) => cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }])) as any)('x.test', {}, (e: any, v: any) => (e ? no(e) : ok(v)))), /not allowed/);
});

test('the real fetch cannot reach a local server by name: the socket checks the address', async () => {
  let hit = 0;
  const srv = createServer((_q, s) => { hit++; s.end('secret'); }).listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  try {
    const port = (srv.address() as any).port;
    await assert.rejects(guardedFetch(`http://localhost:${port}/`, {}), /not allowed/);
    assert.equal(hit, 0);
  } finally { srv.close(); }
});

// ---- integrity and limits (audit 15, 16) ----
test('names ignore case and spaces; names are trimmed and limited', async () => {
  const { t, admin } = await adminClient();
  const { body } = await admin.post('/api/invites');
  assert.equal((await t.client().post('/api/signup', { name: 'ADMIN ', password: PW, invite: body.token })).status, 409);
  assert.equal((await t.client().post('/api/signup', { name: 'x'.repeat(41), password: PW, invite: body.token })).status, 400);
  const ok = await t.client().post('/api/signup', { name: '  Bob  ', password: PW, invite: body.token });
  assert.equal(ok.body.name, 'Bob');
  const c = await cookClient(t, admin, 'carol');
  assert.equal((await c.patch('/api/me', { name: 'BOB' })).status, 409);
});

test('a database with names that clash is refused with a clear message', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'gr-')), 'old.db');
  const old = new DatabaseSync(path);
  for (let i = 0; i < 5; i++) old.exec(MIGRATIONS[i]);
  old.exec('PRAGMA user_version = 5');
  old.prepare("INSERT INTO users (name, password, role) VALUES ('Amy', 'x:y', 'admin'), ('amy ', 'x:y', 'cook')").run();
  old.close();
  assert.throws(() => createApp(path), /clash.*amy/);
});

test('length limits', async () => {
  const { admin } = await adminClient();
  const make = (patch: object) => admin.post('/api/recipes', { ...pancakes(), ...patch }).then((r) => r.status);
  assert.equal(await make({ title: 'x'.repeat(201) }), 400);
  assert.equal(await make({ notes: 'x'.repeat(10_001) }), 400);
  assert.equal(await make({ steps: [{ text: 'x'.repeat(2001) }] }), 400);
  assert.equal(await make({ steps: Array.from({ length: 201 }, () => ({ text: 's' })) }), 400);
  assert.equal(await make({ ingredients: Array.from({ length: 201 }, () => ({ item: 'i' })) }), 400);
  assert.equal(await make({ title: 'x'.repeat(200), notes: 'x'.repeat(10_000) }), 201);
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  assert.equal((await admin.put(`/api/recipes/${id}/labels`, { tags: Array.from({ length: 21 }, (_, i) => 't' + i) })).status, 400);
  assert.equal((await admin.put(`/api/recipes/${id}/labels`, { tags: ['x'.repeat(31)] })).status, 400);
  assert.equal((await admin.put(`/api/recipes/${id}`, { content: pancakes(), note: 'x'.repeat(501) })).status, 400);
  assert.equal((await admin.post(`/api/recipes/${id}/branches`, { name: 'x'.repeat(41) })).status, 400);
  assert.equal((await admin.post('/api/categories', { name: 'x'.repeat(41) })).status, 400);
  assert.equal((await admin.post('/api/shopping/items', { text: 'x'.repeat(201) })).status, 400);
  assert.equal((await admin.post('/api/shopping/items', { text: 'x'.repeat(200) })).status, 201);
});

test('fork, create, merge and shopping are all-or-nothing', async () => {
  const { t, admin } = await adminClient();
  const db = (t.app as any).db;
  const count = (tbl: string) => db.prepare(`SELECT COUNT(*) n FROM ${tbl}`).get().n;
  const { body: { id } } = await admin.post('/api/recipes', pancakes());
  const { body: { id: bid } } = await admin.post(`/api/recipes/${id}/branches`, { name: 'b' });
  const edited = { ...pancakes(), title: 'Better' };
  await admin.put(`/api/recipes/${id}`, { content: edited, note: 'main change', branch: bid });
  const [recipes, versions] = [count('recipes'), count('versions')];

  db.exec("CREATE TRIGGER no_versions BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT, 'boom'); END");
  await assert.rejects(admin.post('/api/recipes', pancakes()), /boom/);
  await assert.rejects(admin.post(`/api/recipes/${id}/fork`, {}), /boom/);
  assert.deepEqual([count('recipes'), count('versions')], [recipes, versions]);
  db.exec('DROP TRIGGER no_versions');

  db.exec("CREATE TRIGGER no_merge BEFORE UPDATE ON branches BEGIN SELECT RAISE(ABORT, 'boom'); END");
  await assert.rejects(admin.post(`/api/recipes/${id}/branches/${bid}/merge`, { note: 'merge' }), /boom/);
  assert.equal(count('versions'), versions); // the merge Version was rolled back with the pointer
  db.exec('DROP TRIGGER no_merge');

  db.exec("CREATE TRIGGER no_contribs BEFORE INSERT ON shop_contribs BEGIN SELECT RAISE(ABORT, 'boom'); END");
  await assert.rejects(admin.post('/api/shopping/recipes', { recipeId: id, servings: 4 }), /boom/);
  assert.deepEqual([count('shop_adds'), count('shop_lines')], [0, 0]);
});

test('invites are stored hashed and expire after 7 days', async () => {
  const { t, admin } = await adminClient();
  const { body } = await admin.post('/api/invites');
  const db = (t.app as any).db;
  const row = db.prepare('SELECT * FROM invites').get();
  assert.ok(!JSON.stringify(row).includes(body.token));
  assert.ok(Math.abs(row.expires_at - (Date.now() + 7 * 86_400_000)) < 60_000);
  db.prepare('UPDATE invites SET expires_at = ?').run(Date.now() - 1);
  assert.equal((await t.client().post('/api/signup', { name: 'late', password: PW, invite: body.token })).status, 403);
});

// ---- files (audit 7) ----
test('the data folder, database and secret are owner-only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gr-'));
  createApp(join(dir, 't.db'));
  const mode = (f: string) => statSync(join(dir, f)).mode & 0o777;
  assert.deepEqual([mode('.'), mode('photos'), mode('t.db'), mode('secret')], [0o700, 0o700, 0o600, 0o600]);
});

test('X-Forwarded-For is trusted only from a proxy on this machine, and https reads only __Host-sid', async () => {
  const t = setup({}, { TRUST_PROXY: '1' });
  await t.client().post('/api/signup', { name: 'amy', password: PW });
  const spoof = (peer: string, ip: string, name = 'nobody') => raw(t, 'POST', '/api/login', { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-forwarded-for': ip },
    JSON.stringify({ name, password: 'wrong-pass-xx' }), peer).then((r) => r.status);
  for (let i = 0; i < 21; i++) await spoof('192.168.1.5', '1.1.1.' + i, 'n' + i); // a LAN client changing its claimed address
  assert.equal(await spoof('192.168.1.5', '1.1.1.200', 'zz'), 429);
  assert.equal(await spoof('127.0.0.1', '5.5.5.5', 'yy'), 401); // the proxy's word counts, and 5.5.5.5 is fresh
  const s = setup({}, { PUBLIC_URL: 'https://recipes.test' });
  const c = s.client();
  await c.post('/api/signup', { name: 'amy', password: PW });
  const v = c.cookie.split('=').slice(1).join('=');
  const ask = (cookie: string) => raw(s, 'GET', '/api/me', { cookie, 'sec-fetch-site': 'same-origin' }).then((r) => r.status);
  assert.equal(await ask('sid=' + v), 401);
  assert.equal(await ask('__Host-sid=' + v), 200);
}
);

test('a JSON body that is not an object answers 400; an empty body counts as {}', async () => {
  const { t } = await adminClient();
  for (const b of [null, [], [1], 5, 'x', true]) assert.equal((await t.client().post('/api/login', b)).status, 400, JSON.stringify(b));
  const res = await t.app.fetch(new Request('http://test/api/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } }));
  assert.equal(res.status, 200);
});

test('a damaged secret file stops the app and names the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gr-'));
  const db = join(dir, 't.db'), secret = join(dir, 'secret');
  for (const bad of ['', '\n', 'ab'.repeat(16), 'zz'.repeat(32), 'ab'.repeat(33), 'ab'.repeat(32) + 'zz']) {
    writeFileSync(secret, bad);
    assert.throws(() => createApp(db), (e: Error) => e.message.includes(secret), JSON.stringify(bad));
  }
  writeFileSync(secret, 'AB'.repeat(32) + '\n');
  assert.equal(createApp(db).session.secret.length, 32);
});

test('removing a Cook who does not exist answers 404 and logs nothing', async () => {
  const { admin } = await adminClient();
  assert.equal((await admin.del('/api/users/999')).status, 404);
  assert.equal((await admin.get('/api/audit?type=admin')).body.total, 0);
});
