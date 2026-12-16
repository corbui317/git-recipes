import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setup } from './helpers.ts';
import { TOKEN_ALLOW } from '../src/tokens.ts';

// shortcut: a line reader for our own strictly laid-out file (paths at 2 spaces, methods at 4), not a YAML parser; swap in one if the layout ever changes.
// It also checks what a real parser would reject or silently drop: a method twice on one path, and path parameters that are not declared.
const spec = (file = '../api/openapi.yaml') => {
  const found = new Set<string>(), problems: string[] = [];
  let path = '', declared = new Set<string>();
  const closePath = () => { for (const n of path.matchAll(/\{([^}]*)\}/g)) if (!declared.has(n[1])) problems.push(`${path}: parameter ${n[1]} is not declared`); };
  for (const line of readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')) {
    const p = /^  (\/\S+):$/.exec(line);
    if (p) { closePath(); path = p[1]; declared = new Set(); }
    const d = /^      - \{ name: (\w+), in: path/.exec(line);
    if (d) declared.add(d[1]);
    const m = /^    (get|post|put|patch|delete):$/.exec(line);
    if (m && path) {
      const key = `${m[1].toUpperCase()} ${path.replace(/\{[^}]*\}/g, '{}')}`;
      if (found.has(key)) problems.push(`${key} appears twice`);
      found.add(key);
    }
  }
  closePath();
  return { found, problems };
};
const canon = (r: RegExp) => r.source.replace(/\\\//g, '/').replace(/^\^/, '').replace(/\$$/, '').replace(/\([^)]*\)/g, '{}');

const code = () => {
  const { app } = setup();
  const set = new Set<string>(app.routes.map((r) => `${r[0]} ${canon(r[1])}`));
  for (const t of TOKEN_ALLOW) {
    assert.ok(app.routes.some((r) => r[0] === t[0] && r[1].source === t[1].source), `token route ${t[0]} ${t[1]} mirrors no Cook-level route`);
    set.add(`${t[0]} ${canon(t[1]).replace('/api/', '/api/token/')}`);
  }
  return set;
};

const diff = (inCode: Set<string>, inSpec: Set<string>) => ({
  missingFromSpec: [...inCode].filter((x) => !inSpec.has(x)),
  missingFromCode: [...inSpec].filter((x) => !inCode.has(x)),
});

test('every route is in openapi.yaml and every entry is a route', () => {
  const { found, problems } = spec();
  assert.deepEqual(diff(code(), found), { missingFromSpec: [], missingFromCode: [] });
  assert.deepEqual(problems, []);
});

test('the check fails when a route or a spec entry is missing, or the file is malformed', () => {
  const inCode = code(), { found } = spec();
  assert.deepEqual(diff(inCode, new Set([...found].filter((x) => x !== 'GET /api/shopping'))).missingFromSpec, ['GET /api/shopping']);
  assert.deepEqual(diff(new Set([...inCode].filter((x) => x !== 'GET /api/me')), found).missingFromCode, ['GET /api/me']);
  const f = join(mkdtempSync(join(tmpdir(), 'gr-spec-')), 'bad.yaml');
  writeFileSync(f, 'paths:\n  /api/x/{id1}:\n    parameters:\n      - { name: id2, in: path, required: true }\n    get:\n    get:\n');
  assert.deepEqual(spec(pathToFileURL(f).href).problems.sort(), ['/api/x/{id1}: parameter id1 is not declared', 'GET /api/x/{} appears twice']);
});

test('no token route can delete a recipe or reach admin, contributors or Settings', () => {
  for (const [method, path] of [...code()].filter(([x]) => x).map((x) => x.split(' '))) {
    if (!path.startsWith('/api/token/')) continue;
    assert.doesNotMatch(path, /contributors|users|invites|settings|audit|tokens|signup|login|logout|password/, `${method} ${path}`);
    if (method === 'DELETE') assert.match(path, /cooklog|favourite|shopping/, `${method} ${path}`);
  }
});
