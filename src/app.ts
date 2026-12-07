import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import { authRoutes } from './auth.ts';
import { recipeRoutes } from './recipes.ts';
import { extraRoutes } from './extras.ts';
import { importRoutes, type Net } from './import.ts';

export class HttpError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export type Ctx = {
  db: DatabaseSync;
  req: Request;
  url: URL;
  params: string[];
  body: any;
  user: { id: number; name: string; role: 'admin' | 'cook' } | null;
  dataDir: string;
  net: Net;
  setCookie: (v: string) => void;
};
export type Handler = (c: Ctx) => unknown | Promise<unknown>;
export type Route = [method: string, pattern: RegExp, handler: Handler, open?: boolean];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, used_by INTEGER);
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, category_id INTEGER,
  original_id INTEGER, original_deleted INTEGER NOT NULL DEFAULT 0, pulled_version_id INTEGER);
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL, name TEXT NOT NULL,
  base_version_id INTEGER NOT NULL, merged INTEGER NOT NULL DEFAULT 0);
-- branch_id NULL means the Main line; parent2 is set on Merge and Pull Versions
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL, branch_id INTEGER, n INTEGER NOT NULL,
  parent1 INTEGER, parent2 INTEGER, author_id INTEGER NOT NULL, note TEXT NOT NULL,
  created_at TEXT NOT NULL, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contributors (recipe_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (recipe_id, user_id));
CREATE TABLE IF NOT EXISTS tags (recipe_id INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (recipe_id, tag));
CREATE TABLE IF NOT EXISTS favourites (user_id INTEGER NOT NULL, recipe_id INTEGER NOT NULL, PRIMARY KEY (user_id, recipe_id));
-- Cook log entries sit outside history: adding one saves no Version
CREATE TABLE IF NOT EXISTS cook_log (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL, version_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  date TEXT NOT NULL, note TEXT NOT NULL);
-- Shopping list: an addition remembers what it put on each line, so removing a Recipe takes exactly that back
CREATE TABLE IF NOT EXISTS shop_adds (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, recipe_id INTEGER NOT NULL, version_id INTEGER NOT NULL, servings REAL NOT NULL);
CREATE TABLE IF NOT EXISTS shop_lines (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, key TEXT NOT NULL, item TEXT NOT NULL, unit TEXT, text TEXT,
  extra INTEGER NOT NULL DEFAULT 0, ticked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS shop_contribs (add_id INTEGER NOT NULL, line_id INTEGER NOT NULL, qty REAL NOT NULL);
`;

const pub = (f: string) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

const FILES: Record<string, string> = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };

// `net` is injectable so tests never touch the network.
export function createApp(dbPath: string, net: Partial<Net> = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  // Databases made before v2 lack these columns.
  const cols = (db.prepare('PRAGMA table_info(recipes)').all() as any[]).map((c) => c.name);
  for (const [col, type] of [['cover', 'TEXT'], ['cover_at', 'INTEGER'], ['source', 'TEXT']])
    if (!cols.includes(col)) db.exec(`ALTER TABLE recipes ADD COLUMN ${col} ${type}`);
  const dataDir = join(dirname(dbPath), 'photos');
  mkdirSync(dataDir, { recursive: true });
  const routes: Route[] = [...authRoutes, ...recipeRoutes, ...extraRoutes, ...importRoutes];
  const netFull: Net = { fetch: globalThis.fetch, lookup: dnsLookup, ...net };

  async function fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && FILES[url.pathname])
      return new Response(pub(FILES[url.pathname]), { headers: { 'content-type': TYPES[FILES[url.pathname].split('.')[1]] } });
    const cookies: string[] = [];
    try {
      let route: Route | undefined;
      let params: string[] = [];
      for (const r of routes) {
        const m = r[0] === req.method && url.pathname.match(r[1]);
        if (m) { route = r; params = m.slice(1); break; }
      }
      if (!route) throw new HttpError(404, 'not found');
      const token = /(?:^|; )sid=([^;]*)/.exec(req.headers.get('cookie') ?? '')?.[1];
      const user = (token && db.prepare(
        "SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.removed = 0",
      ).get(token)) as Ctx['user'] || null;
      if (!user && !route[3]) throw new HttpError(401, 'login required');
      let body: any = {};
      if (req.method !== 'GET' && req.method !== 'DELETE') {
        if (req.headers.get('content-type')?.startsWith('image/')) body = new Uint8Array(await req.arrayBuffer());
        else {
        const text = await req.text();
        try { body = text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, 'invalid JSON'); }
        }
      }
      const out = await route[2]({ db, req, url, params, body, user, dataDir, net: netFull, setCookie: (v) => cookies.push(v) });
      const { __status, ...data } = (out ?? { ok: true }) as any;
      const res = out instanceof Response ? out : Response.json(Array.isArray(out) ? out : data, { status: __status });
      cookies.forEach((v) => res.headers.append('set-cookie', v));
      return res;
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: e.message, ...(e.data as object) }, { status: e.status });
      throw e;
    }
  }
  return { fetch, db };
}
