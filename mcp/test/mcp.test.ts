import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { setup, adminClient, pancakes } from '../../test/helpers.ts';
import { makeApi } from '../src/api.ts';
import { makeServer } from '../src/tools.ts';
import { makeHandler } from '../src/http.ts';

const all = { recipes: 'change', cooklog: 'change', shopping: 'change', favourites: 'change' };
const seeOnly = { recipes: 'see', cooklog: 'off', shopping: 'off', favourites: 'off' };

async function world(scopes: Record<string, string> = all) {
  const { t, admin } = await adminClient();
  const token = (await admin.post('/api/tokens', { name: 'claude', scopes })).body.token as string;
  const send = (r: Request) => t.app.fetch(r);
  const mcp = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([makeServer(makeApi('http://test', token, send)).connect(a), mcp.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await mcp.callTool({ name, arguments: args });
    const text = r.content[0].text as string;
    let data: any = text; try { data = JSON.parse(text); } catch {}
    return { error: !!r.isError, data };
  };
  // an edit_recipe that has just read the line it saves on
  const edit = async (args: { recipe_id: number; branch?: number } & Record<string, unknown>): ReturnType<typeof call> =>
    call('edit_recipe', { version_id: (await call('get_recipe', { recipe_id: args.recipe_id, ...(args.branch ? { branch: args.branch } : {}) })).data.version.id, ...args });
  return { t, admin, token, send, call, edit, mcp };
}

test('every tool works against the real api with a real token', async () => {
  const { call, mcp, t, edit } = await world();
  assert.equal((await mcp.listTools()).tools.length, 18);

  const made = await call('create_recipe', pancakes());
  assert.equal(made.error, false);
  const id = made.data.id;
  assert.equal((await call('search_recipes', { q: 'panc' })).data.length, 1);
  assert.equal((await call('search_recipes', { q: 'nothing' })).data.length, 0);
  assert.deepEqual((await call('list_categories')).data, []);
  const got = await call('get_recipe', { recipe_id: id, servings: 8 });
  assert.equal(got.data.content.ingredients[0].qty, 400);

  const saved = await edit({ recipe_id: id, note: 'less butter', ingredients: [{ item: 'flour', qty: 200, unit: 'g' }] });
  assert.equal(saved.error, false);
  const hist = await call('version_history', { recipe_id: id });
  assert.equal(hist.data.length, 2);
  const [v2, v1] = hist.data;
  assert.equal(v2.note, 'less butter');
  assert.equal((await call('get_version', { recipe_id: id, version_id: v1.id })).data.content.ingredients.length, 3);
  assert.ok((await call('compare_versions', { recipe_id: id, from_version_id: v1.id, to_version_id: v2.id })).data.changes.length > 0);
  assert.equal((await call('get_recipe', { recipe_id: id })).data.content.steps.length, 2); // untouched fields stay

  const br = await call('start_branch', { recipe_id: id, name: 'oat' });
  await edit({ recipe_id: id, branch: br.data.id, note: 'oat milk', notes: 'Use oat milk always' });
  const prev = await call('merge_branch', { recipe_id: id, branch_id: br.data.id });
  assert.equal(prev.error, false);
  assert.equal((await call('merge_branch', { recipe_id: id, branch_id: br.data.id, commit: true, note: 'take oat' })).error, false);
  assert.equal((await call('get_recipe', { recipe_id: id })).data.content.notes, 'Use oat milk always');

  const fork = await call('fork_recipe', { recipe_id: id });
  assert.notEqual(fork.data.id, id);
  assert.equal((await call('pull_from_original', { recipe_id: fork.data.id })).error, true); // nothing new: 409 is a tool error
  await edit({ recipe_id: id, note: 'more salt', steps: [{ text: 'Mix' }, { text: 'Fry' }, { text: 'Salt' }] });
  assert.equal((await call('pull_from_original', { recipe_id: fork.data.id })).error, false);
  assert.equal((await call("pull_from_original", { recipe_id: fork.data.id, commit: true })).error, false);

  assert.equal((await call('log_cook', { recipe_id: id, note: 'good' })).error, false);
  assert.equal((await call('add_to_shopping_list', { recipe_id: id, servings: 4 })).error, false);
  assert.ok((await call('show_shopping_list')).data);
  assert.equal((await call('add_favourite', { recipe_id: id })).error, false);
  assert.equal((await call('list_favourites')).data.length, 1);
  assert.equal((await call('search_recipes', { favourites_only: true })).data.length, 1);
  assert.equal((await call('remove_favourite', { recipe_id: id })).error, false);
  assert.equal((await call('list_favourites')).data.length, 0);
  assert.equal((t.app.db.prepare('SELECT COUNT(*) n FROM cook_log').get() as any).n, 1);
});

test('a missing scope is a clear tool error, not a crash', async () => {
  const { call, admin } = await world(seeOnly);
  const { body } = await admin.post('/api/recipes', pancakes());
  assert.equal((await call('get_recipe', { recipe_id: body.id })).error, false);
  const w = await call('create_recipe', pancakes());
  assert.equal(w.error, true);
  assert.match(w.data, /needs recipes: change access/);
  const s = await call('show_shopping_list');
  assert.equal(s.error, true);
  assert.match(s.data, /shopping/);
  assert.equal((await call('get_recipe', { recipe_id: 9999 })).error, true);
});

test('the api sees the real client address that nginx forwarded', async () => {
  const { t, token } = await world();
  const seen: (string | null)[] = [];
  const send = (r: Request) => { seen.push(r.headers.get('x-forwarded-for')); return t.app.fetch(r); };
  const handler = makeHandler({ apiUrl: 'http://test', send });
  const res = await handler(new Request('http://x/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': '9.9.9.9, 203.0.113.7', 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }));
  assert.equal(res.status, 200);
  assert.ok(seen.length >= 1 && seen.every((x) => x === '203.0.113.7'));
});

test('a malformed Host header cannot crash the real server process', async () => {
  const { spawn } = await import('node:child_process');
  const { request } = await import('node:http');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/http.ts'], { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, PORT: '4177', API_URL: 'http://127.0.0.1:1' } });
  const get = (host: string) => new Promise<number>((ok, no) => {
    const r = request({ host: '127.0.0.1', port: 4177, path: '/mcp', method: 'POST', headers: { host } }, (res) => { res.resume(); ok(res.statusCode!); });
    r.on('error', no); r.end('{}');
  });
  try {
    for (let i = 0; i < 40; i++) { try { await get('ok'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    for (const h of ['a%zz', 'a|b', '[::1']) assert.equal(await get(h), 401);
    assert.equal(await get('ok'), 401); // still up, and answering
    assert.equal(child.exitCode, null);
  } finally { child.kill(); }
});

test('the http server is stateless, checks the token on every call and refuses foreign origins', async () => {
  const { t, admin, token, send } = await world();
  const handler = makeHandler({ apiUrl: 'http://test', publicUrl: 'https://cook.example.ts.net', send });
  const srv = createServer(async (nreq, nres) => {
    const chunks: Buffer[] = []; for await (const c of nreq) chunks.push(c);
    const r = await handler(new Request('http://x' + nreq.url, { method: nreq.method, headers: nreq.headers as any, body: nreq.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    nres.writeHead(r.status, Object.fromEntries(r.headers)); nres.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((ok) => srv.listen(0, ok));
  const url = `http://127.0.0.1:${(srv.address() as any).port}/mcp`;
  const init = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const post = (headers: Record<string, string>) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(init) });
  try {
    const client = new Client({ name: 't', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    assert.equal((await client.listTools()).tools.length, 18);
    const r = await client.callTool({ name: 'create_recipe', arguments: pancakes() }) as any;
    assert.equal(r.isError, undefined);
    await client.close();

    assert.equal((await post({})).status, 401);
    assert.equal((await post({ authorization: 'Bearer grt_' + '0'.repeat(64) })).status, 401);
    assert.equal((await post({ authorization: `Bearer ${token}`, origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({ authorization: `Bearer ${token}`, origin: 'https://cook.example.ts.net' })).status, 200);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token}` } })).status, 405);

    // revoking the token stops the very next call: nothing is cached
    const id = (await admin.get('/api/tokens')).body[0].id;
    await admin.del(`/api/tokens/${id}`);
    assert.equal((await post({ authorization: `Bearer ${token}` })).status, 401);
    assert.equal((t.app.db.prepare('SELECT COUNT(*) n FROM recipes').get() as any).n, 1);
  } finally { srv.close(); }
});

test('saving the same lines back through Claude keeps their identity', async () => {
  const { call, edit } = await world();
  const id = (await call('create_recipe', pancakes())).data.id;
  const before = (await call('get_recipe', { recipe_id: id })).data;
  const { ingredients, steps } = before.content;
  assert.equal((await edit({ recipe_id: id, note: 'same again', ingredients, steps })).error, false);
  const [v2, v1] = (await call('version_history', { recipe_id: id })).data;
  assert.deepEqual((await call('compare_versions', { recipe_id: id, from_version_id: v1.id, to_version_id: v2.id })).data.changes, []);
});

test('a Merge or Pull choice is ours or theirs, and nothing else', async () => {
  const { call, edit } = await world();
  const id = (await call('create_recipe', pancakes())).data.id;
  const br = (await call('start_branch', { recipe_id: id, name: 'oat' })).data.id;
  const fork = (await call('fork_recipe', { recipe_id: id })).data.id;
  await edit({ recipe_id: id, branch: br, note: 'b', title: 'Oat pancakes' });
  await edit({ recipe_id: id, note: 'm', title: 'Fluffy pancakes' });
  await edit({ recipe_id: fork, note: 'f', title: 'My pancakes' });
  const title = async (r: number) => (await call('get_recipe', { recipe_id: r })).data.content.title;

  const merge = { recipe_id: id, branch_id: br, commit: true };
  assert.equal((await call('merge_branch', { ...merge, choices: { title: 'keep mine' } })).error, true);
  assert.equal((await call('pull_from_original', { recipe_id: fork, commit: true, choices: { title: 'keep mine' } })).error, true);
  assert.equal(await title(id), 'Fluffy pancakes');
  assert.equal(await title(fork), 'My pancakes');
  assert.equal((await call('merge_branch', { ...merge, choices: { title: 'theirs' } })).error, false);
  assert.equal(await title(id), 'Oat pancakes');
  assert.equal((await call('pull_from_original', { recipe_id: fork, commit: true, choices: { title: 'ours' } })).error, false);
  assert.equal(await title(fork), 'My pancakes');
});

test('the tool descriptions say what the api really accepts', async () => {
  const { mcp } = await world();
  const tools = Object.fromEntries((await mcp.listTools()).tools.map((x) => [x.name, x]));
  assert.ok((tools.log_cook.inputSchema.required as string[]).includes('note'));
  for (const n of ['merge_branch', 'pull_from_original']) assert.match(JSON.stringify(tools[n].inputSchema), /keep what the Recipe has/);
  assert.match(JSON.stringify(tools.edit_recipe.inputSchema), /send it back/i);
  assert.match(tools.list_favourites.description!, /Needs favourites: see\./);
});

test('an edit based on a Version someone has since replaced is refused', async () => {
  const { call } = await world();
  const id = (await call('create_recipe', pancakes())).data.id;
  const read = (await call('get_recipe', { recipe_id: id })).data.version.id;
  await call('edit_recipe', { recipe_id: id, note: 'first', notes: 'first', version_id: read });
  const late = await call('edit_recipe', { recipe_id: id, note: 'late', notes: 'late', version_id: read });
  assert.equal(late.error, true);
  assert.match(late.data, /saved a newer version/);
  assert.equal((await call('get_recipe', { recipe_id: id })).data.content.notes, 'first');
});

test('a Recipe with no prep or cook time can be sent back as read', async () => {
  const { call, edit } = await world();
  const id = (await call('create_recipe', { ...pancakes(), prepMinutes: undefined, cookMinutes: undefined })).data.id;
  const { content } = (await call('get_recipe', { recipe_id: id })).data;
  assert.equal(content.prepMinutes, null);
  const saved = await edit({ recipe_id: id, note: 'whole recipe back', ...content });
  assert.equal(saved.error, false, String(saved.data));
  assert.equal((await call('create_recipe', content)).error, false);
});
