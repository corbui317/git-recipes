import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { authRoutes } from './auth.ts';
import { recipeRoutes } from './recipes.ts';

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
  setCookie: (v: string) => void;
};
export type Handler = (c: Ctx) => unknown;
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
`;

const pub = (f: string) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

export function createApp(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  const routes: Route[] = [...authRoutes, ...recipeRoutes];

  async function fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && ['/', '/app.js', '/ids.js'].includes(url.pathname))
      return new Response(pub(url.pathname === '/' ? 'index.html' : url.pathname.slice(1)), {
        headers: { 'content-type': url.pathname === '/' ? 'text/html' : 'text/javascript' },
      });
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
        const text = await req.text();
        try { body = text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, 'invalid JSON'); }
      }
      const out = route[2]({ db, req, url, params, body, user, setCookie: (v) => cookies.push(v) });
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
