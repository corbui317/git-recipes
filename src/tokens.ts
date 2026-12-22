// API tokens: `grt_` + 256 random bits, shown once, stored as SHA-256. They work only on /api/token/*, as a bearer and nothing else.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { HttpError, LIMIT, text } from './http.ts';
import type { Route, TokenRule } from './app.ts';
import { sha } from './password.ts';

export const SCOPES = ['recipes', 'cooklog', 'shopping', 'favourites'] as const;
export type Scopes = Record<(typeof SCOPES)[number], 'off' | 'see' | 'change'>;
const RANK = { off: 0, see: 1, change: 2 } as const;
const MAX_TOKENS = 20;

export const tokenRoutes: Route[] = [
  ['GET', /^\/api\/tokens$/, (c) => (c.db.prepare('SELECT id, name, scopes, created_at createdAt, expires_at expiresAt, last_used_at lastUsedAt, uses FROM api_tokens WHERE user_id = ? ORDER BY id').all(c.user!.id) as any[])
    .map((t) => ({ ...t, scopes: JSON.parse(t.scopes) }))],
  ['POST', /^\/api\/tokens$/, (c) => {
    const name = text(c.body.name, LIMIT.name, 'name');
    const given = c.body.scopes;
    if (!given || typeof given !== 'object') throw new HttpError(400, 'scopes required');
    const scopes = {} as Scopes;
    for (const s of SCOPES) {
      const v = given[s] ?? 'off';
      if (!(v in RANK)) throw new HttpError(400, `${s} must be off, see or change`);
      scopes[s] = v;
    }
    if (SCOPES.every((s) => scopes[s] === 'off')) throw new HttpError(400, 'give the token access to something');
    const days = c.body.days ?? 90;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'days must be 1 to 365');
    if ((c.db.prepare('SELECT COUNT(*) n FROM api_tokens WHERE user_id = ?').get(c.user!.id) as any).n >= MAX_TOKENS) throw new HttpError(409, `at most ${MAX_TOKENS} tokens`);
    const token = 'grt_' + randomBytes(32).toString('hex');
    const { session_version } = c.db.prepare('SELECT session_version FROM users WHERE id = ?').get(c.user!.id) as any;
    const now = Date.now(), expiresAt = new Date(now + days * 86_400_000).toISOString();
    const id = Number(c.db.prepare('INSERT INTO api_tokens (user_id, name, token_hash, scopes, session_version, created_at, expires_at) VALUES (?,?,?,?,?,?,?)')
      .run(c.user!.id, name, sha(token), JSON.stringify(scopes), session_version, new Date(now).toISOString(), expiresAt).lastInsertRowid);
    c.audit('token.create', { detail: { id, name, scopes } });
    return { id, name, token, scopes, expiresAt, __status: 201 };
  }],
  ['DELETE', /^\/api\/tokens\/(\d+)$/, (c) => {
    const id = Number(c.params[0]);
    if (!c.db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, c.user!.id).changes) throw new HttpError(404, 'token not found');
    c.audit('token.revoke', { detail: { id } });
  }],
];

export type TokenUser = { user: { id: number; name: string; role: 'cook' }; token: { id: number; name: string; scopes: Scopes } };

// null when the bearer is missing, wrong, expired, revoked, or the Cook has since signed out everywhere, changed password or been removed.
export function findToken(db: DatabaseSync, bearer: string | null): TokenUser | null {
  const m = /^Bearer (grt_[0-9a-f]{64})$/.exec(bearer ?? '');
  if (!m) return null;
  const h = sha(m[1]); // the lookup is by hash, so there is no secret-dependent comparison to time
  const t = db.prepare(`SELECT t.id, t.name, t.scopes, t.token_hash, t.expires_at, u.id uid, u.name uname FROM api_tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ? AND u.removed = 0 AND u.session_version = t.session_version`).get(h) as any;
  if (!t || Date.parse(t.expires_at) <= Date.now()) return null;
  db.prepare('UPDATE api_tokens SET last_used_at = ?, uses = uses + 1 WHERE id = ?').run(new Date().toISOString(), t.id);
  // Always a plain Cook, even for an Admin: tokens never carry admin powers.
  return { user: { id: t.uid, name: t.uname, role: 'cook' }, token: { id: t.id, name: t.name, scopes: JSON.parse(t.scopes) } };
}

// The route's rule that the token's scopes satisfy, or undefined (and `need` is the rule to name in the error).
// A rule with a `when` is the more specific one for that request, so it replaces the plain one: ?favourites=1 needs Favourites, not Recipes alone.
export function allowed(who: TokenUser, rules: TokenRule | TokenRule[] = [], url: URL) {
  const hits = [rules].flat().filter((r) => !r.when || r.when(url));
  const specific = hits.filter((r) => r.when), use = specific.length ? specific : hits;
  return { need: use[0], rule: use.find((r) => !r.area || RANK[who.token.scopes[r.area]] >= RANK[r.level]) };
}
