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
`;

const pub = (f: string) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

export function createApp(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  const routes: Route[] = [...authRoutes, ...recipeRoutes];

  async function fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/app.js'))
      return new Response(pub(url.pathname === '/' ? 'index.html' : 'app.js'), {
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
        try { body = await req.json(); } catch { throw new HttpError(400, 'invalid JSON'); }
      }
      const out = route[2]({ db, req, url, params, body, user, setCookie: (v) => cookies.push(v) });
      const res = out instanceof Response ? out : Response.json(out ?? { ok: true }, { status: (out as any)?.__status });
      cookies.forEach((v) => res.headers.append('set-cookie', v));
      return res;
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: e.message, ...(e.data as object) }, { status: e.status });
      throw e;
    }
  }
  return { fetch, db };
}
