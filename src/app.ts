import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from './http.ts';
import { openDb } from './db.ts';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import { authRoutes } from './auth.ts';
import { recipeRoutes } from './recipes.ts';
import { coverRoutes } from './cover.ts';
import { favouriteRoutes } from './favourites.ts';
import { cookLogRoutes } from './cooklog.ts';
import { shoppingRoutes } from './shopping.ts';
import { importRoutes, type Net } from './import.ts';
import { oidcRoutes, makeOidc, type Oidc } from './oidc.ts';

export { HttpError };

export type Ctx = {
  db: DatabaseSync;
  req: Request;
  url: URL;
  params: string[];
  body: any;
  user: { id: number; name: string; role: 'admin' | 'cook' } | null;
  dataDir: string;
  net: Net;
  oidc: Oidc | null;
  setCookie: (v: string) => void;
};
export type Handler = (c: Ctx) => unknown | Promise<unknown>;
export type Route = [method: string, pattern: RegExp, handler: Handler, open?: boolean];

const pub = (f: string) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');

const FILES: Record<string, string> = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css', '/favicon.svg': 'favicon.svg', '/table.svg': 'table.svg' };
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };

// `net` is injectable so tests never touch the network.
// `env` is injectable too: PUBLIC_URL and OIDC_* come from it.
export function createApp(dbPath: string, net: Partial<Net> = {}, env: Record<string, string | undefined> = process.env) {
  const db = openDb(dbPath);
  const dataDir = join(dirname(dbPath), 'photos');
  mkdirSync(dataDir, { recursive: true });
  const routes: Route[] = [...authRoutes, ...recipeRoutes, ...coverRoutes, ...favouriteRoutes, ...cookLogRoutes, ...shoppingRoutes, ...importRoutes, ...oidcRoutes];
  const netFull: Net = { fetch: globalThis.fetch, lookup: dnsLookup, ...net };
  const oidc = makeOidc(env, netFull);
  const secure = !!env.PUBLIC_URL?.startsWith('https://');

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
      const out = await route[2]({ db, req, url, params, body, user, dataDir, net: netFull, oidc, setCookie: (v) => cookies.push(secure ? v + '; Secure' : v) });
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
