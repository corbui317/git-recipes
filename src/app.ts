import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from './http.ts';
import { openDb } from './db.ts';
import { mkdirSync, mkdtempSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import { authRoutes } from './auth.ts';
import { adminRoutes } from './admin.ts';
import { categoryRoutes } from './categories.ts';
import { recipeRoutes } from './recipes.ts';
import { coverRoutes } from './cover.ts';
import { shareRoutes } from './share.ts';
import { favouriteRoutes } from './favourites.ts';
import { cookLogRoutes } from './cooklog.ts';
import { shoppingRoutes } from './shopping.ts';
import { importRoutes, guardedFetch, type Net } from './import.ts';
import { auditRoutes, record } from './audit.ts';
import { loadSecret, sessionFrom } from './session.ts';
import { makeThrottle, type Throttle } from './throttle.ts';
import { oidcRoutes, makeOidc, type Oidc } from './oidc.ts';
import { passkeyRoutes, makeFlows, type Flows } from './passkeys.ts';
import { tokenRoutes, findToken, allowed, type Scopes, type TokenUser } from './tokens.ts';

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
  env: Record<string, string | undefined>;
  ip: string;
  throttle: Throttle;
  flows: Flows;
  token: TokenUser['token'] | null;
  session: { secret: Buffer; secure: boolean; days: number };
  audit: (kind: string, o?: { actor?: number | null; target?: number | null; detail?: Record<string, unknown> }) => void;
};
export type Handler = (c: Ctx) => unknown | Promise<unknown>;
// The token scope that lets a script use the route under /api/token/ (area null: any token). `when` narrows a rule to some
// requests, and `handler` answers a token instead of the route's own.
export type TokenRule = { area: keyof Scopes | null; level: 'see' | 'change'; when?: (u: URL) => boolean; handler?: Handler };
// Who may use a route and what it takes are written on it: `open` needs no sign-in, `image` takes an image body
// instead of JSON, and a route without a `token` rule is closed to tokens.
export type Route = [method: string, pattern: RegExp, handler: Handler, opts?: { open?: true; image?: true; token?: TokenRule | TokenRule[] }];

// `net` is injectable so tests never touch the network.
// `env` is injectable too: PUBLIC_URL, OIDC_*, TRUST_PROXY, SESSION_DAYS, AUDIT_* come from it.
export function createApp(dbPath: string, net: Partial<Net> = {}, env: Record<string, string | undefined> = process.env) {
  const dir = dbPath === ':memory:' ? mkdtempSync(join(tmpdir(), 'gr-mem-')) : dirname(dbPath); // photos and the secret live beside the database
  const dataDir = join(dir, 'photos');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = openDb(dbPath);
  // Files made by an older version may be world-readable.
  for (const f of [dir, dataDir, dbPath]) try { chmodSync(f, f === dbPath ? 0o600 : 0o700); } catch {}
  for (const f of readdirSync(dataDir)) try { chmodSync(join(dataDir, f), 0o600); } catch {}
  const routes: Route[] = [...authRoutes, ...adminRoutes, ...categoryRoutes, ...auditRoutes, ...recipeRoutes, ...coverRoutes, ...shareRoutes, ...favouriteRoutes, ...cookLogRoutes, ...shoppingRoutes, ...importRoutes, ...oidcRoutes, ...tokenRoutes, ...passkeyRoutes];
  const netFull: Net = { fetch: globalThis.fetch, importFetch: net.fetch ?? guardedFetch, lookup: dnsLookup, ...net };
  const oidc = makeOidc(env, netFull);
  const secure = !!env.PUBLIC_URL?.startsWith('https://');
  const session = { secret: loadSecret(dir), secure, days: Number(env.SESSION_DAYS) > 0 ? Number(env.SESSION_DAYS) : 90 };
  const throttle = makeThrottle(), tokenThrottle = makeThrottle(), flows = makeFlows();

  // Writes must come from the app's own origin: Sec-Fetch-Site, or else an Origin equal to PUBLIC_URL (or the Host).
  const sameOrigin = (req: Request) => {
    const site = req.headers.get('sec-fetch-site');
    if (site) return site === 'same-origin' || site === 'none';
    const origin = req.headers.get('origin');
    if (!origin) return false;
    try { return new URL(origin).origin === (env.PUBLIC_URL ? new URL(env.PUBLIC_URL).origin : `${new URL(origin).protocol}//${req.headers.get('host')}`); } catch { return false; }
  };
  // The address the throttle and the log see. With TRUST_PROXY=1 and a proxy on this machine (loopback, or Docker's bridge 172.16/12),
  // it is the last X-Forwarded-For entry, which that proxy added. A header from any other peer is ignored: anyone could forge it.
  const fromProxy = (ip: string) => /^(127\.|::1$|::ffff:127\.|(::ffff:)?172\.(1[6-9]|2\d|3[01])\.)/i.test(ip);
  const addressOf = (req: Request, socketIp: string) =>
    (env.TRUST_PROXY === '1' && fromProxy(socketIp) && req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()) || socketIp;

  async function fetch(req: Request, socketIp = '127.0.0.1'): Promise<Response> {
    const res = await handle(req, addressOf(req, socketIp));
    res.headers.set('x-content-type-options', 'nosniff');
    return res;
  }

  async function handle(req: Request, ip: string): Promise<Response> {
    const rawUrl = new URL(req.url);
    // /api/token/x runs the Cook-level /api/x handler, for a bearer token only (checked below).
    const viaToken = rawUrl.pathname.startsWith('/api/token/');
    const url = viaToken ? new URL('/api/' + rawUrl.pathname.slice('/api/token/'.length) + rawUrl.search, rawUrl) : rawUrl;
    const cookies: string[] = [];
    try {
      let route: Route | undefined;
      let params: string[] = [];
      for (const r of routes) {
        const m = r[0] === req.method && url.pathname.match(r[1]);
        if (m) { route = r; params = m.slice(1); break; }
      }
      if (!route) throw new HttpError(404, 'not found');
      let tok: TokenUser | null = null, tokenHandler: Handler | undefined;
      if (viaToken) {
        // The bearer is the only credential: a session cookie beside it is refused, so a browser can't be tricked into riding one.
        if (/(^|;\s*)(__Host-sid|sid)=/.test(req.headers.get('cookie') ?? '')) throw new HttpError(401, 'token routes take only the bearer token, no cookie');
        tok = findToken(db, req.headers.get('authorization'));
        if (!tok) {
          tokenThrottle.gate(ip); tokenThrottle.fail(ip); // its own pauses, so an old script never locks anyone out of sign-in
          throw new HttpError(401, 'invalid, expired or revoked token');
        }
        const a = allowed(tok, route[3]?.token, url);
        if (!a.rule) {
          record(db, env, 'token.refused', { actor: tok.user.id, ip, detail: { token: tok.token.id, method: req.method, path: rawUrl.pathname } });
          throw new HttpError(403, a.need ? `this token needs ${a.need.area}: ${a.need.level} access` : 'tokens cannot use this route');
        }
        tokenHandler = a.rule.handler;
      } else if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) throw new HttpError(403, 'cross-site request refused');
      const s = viaToken ? null : sessionFrom(session.secret, req.headers.get('cookie') ?? '', secure);
      const user = tok?.user ?? ((s && db.prepare('SELECT id, name, role FROM users WHERE id = ? AND removed = 0 AND session_version = ?').get(s.uid, s.ver)) as Ctx['user'] || null);
      if (!user && !route[3]?.open) throw new HttpError(401, 'login required');
      let body: any = {};
      if (req.method !== 'GET' && req.method !== 'DELETE') {
        const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (route[3]?.image) {
          if (!type.startsWith('image/')) throw new HttpError(415, 'send an image');
          body = new Uint8Array(await req.arrayBuffer());
        } else {
          if (type !== 'application/json') throw new HttpError(415, 'send JSON with content-type application/json');
          const text = await req.text();
          try { body = text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, 'invalid JSON'); }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'send a JSON object');
        }
      }
      const c: Ctx = {
        db, req, url, params, body, user, dataDir, net: netFull, oidc, env, ip, throttle, flows, session, token: tok?.token ?? null,
        setCookie: (v) => cookies.push(secure ? v + '; Secure' : v),
        audit: (kind, o) => record(db, env, kind, { actor: c.user?.id, ip, ...o }),
      };
      const out = await (tokenHandler ?? route[2])(c);
      if (tok && req.method !== 'GET') c.audit('token.write', { detail: { token: tok.token.id, method: req.method, path: rawUrl.pathname } });
      const { __status, ...data } = (out ?? { ok: true }) as any;
      const res = out instanceof Response ? out : Response.json(Array.isArray(out) ? out : data, { status: __status });
      cookies.forEach((v) => res.headers.append('set-cookie', v));
      return res;
    } catch (e) {
      if (e instanceof HttpError) {
        const retry = (e.data as any)?.retryAfter;
        return Response.json({ error: e.message, ...(e.data as object) }, { status: e.status, headers: retry ? { 'retry-after': String(retry) } : {} });
      }
      throw e;
    }
  }
  return { fetch, db, oidc, session, routes };
}
