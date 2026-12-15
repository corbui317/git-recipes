import { randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import { HttpError, type Ctx, type Route } from './app.ts';
import { startSession } from './auth.ts';
import type { Net } from './import.ts';

export type OidcConfig = {
  publicUrl: string; issuer: string; clientId: string; clientSecret: string; label: string;
  matchClaim: 'sub' | 'email'; adminGroup?: string; userGroup?: string; groupsClaim: string;
};
export type Oidc = { cfg: OidcConfig; discover: () => Promise<client.Configuration>; flows: Map<string, Flow> };
type Flow = { state: string; nonce: string; verifier: string; linkUserId: number | null; exp: number };

// OIDC is off unless an OIDC_* variable is set; a half-set-up config is an error, not a silent "off".
export function oidcFromEnv(env: Record<string, string | undefined>): OidcConfig | null {
  if (!Object.keys(env).some((k) => k.startsWith('OIDC_') && env[k])) return null;
  const missing = ['PUBLIC_URL', 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`OIDC is only partly set up: also set ${missing.join(', ')}`);
  if (!env.OIDC_ADMIN_GROUP && !env.OIDC_USER_GROUP) throw new Error('OIDC needs OIDC_ADMIN_GROUP and/or OIDC_USER_GROUP, or nobody could sign in');
  const matchClaim = env.OIDC_MATCH_CLAIM || 'sub';
  if (matchClaim !== 'sub' && matchClaim !== 'email') throw new Error('OIDC_MATCH_CLAIM must be sub or email');
  try { new URL(env.PUBLIC_URL!); new URL(env.OIDC_ISSUER!); } catch { throw new Error('PUBLIC_URL and OIDC_ISSUER must be full URLs'); }
  return {
    publicUrl: env.PUBLIC_URL!.replace(/\/+$/, ''), issuer: env.OIDC_ISSUER!, clientId: env.OIDC_CLIENT_ID!, clientSecret: env.OIDC_CLIENT_SECRET!,
    label: env.OIDC_LABEL || 'single sign-on', matchClaim, adminGroup: env.OIDC_ADMIN_GROUP || undefined, userGroup: env.OIDC_USER_GROUP || undefined,
    groupsClaim: env.OIDC_GROUPS_CLAIM || 'groups',
  };
}

export function makeOidc(env: Record<string, string | undefined>, net: Net): Oidc | null {
  const cfg = oidcFromEnv(env);
  if (!cfg) return null;
  let found: Promise<client.Configuration> | undefined;
  const discover = () => (found ??= client.discovery(new URL(cfg.issuer), cfg.clientId, undefined, client.ClientSecretBasic(cfg.clientSecret), {
    [client.customFetch]: net.fetch as any,
    execute: cfg.issuer.startsWith('http://') ? [client.allowInsecureRequests] : [], // plain http only for a provider on the LAN
  }).catch((e) => { found = undefined; throw e; }));
  return { cfg, discover, flows: new Map() };
}

const FLOW_COOKIE = 'oidc_flow';
const back = (c: Ctx, hash: string, cookies = true) => {
  if (cookies) c.setCookie(`${FLOW_COOKIE}=; Path=/api/auth/oidc; Max-Age=0`);
  return new Response(null, { status: 302, headers: { location: '/#' + hash } });
};
const refuse = (c: Ctx, msg: string) => back(c, 'oidc_error=' + encodeURIComponent(msg));

export const oidcRoutes: Route[] = [
  ['GET', /^\/api\/auth\/oidc\/start$/, async (c) => {
    const o = c.oidc;
    if (!o) throw new HttpError(404, 'OIDC is not set up');
    const link = c.url.searchParams.get('link') === '1';
    if (link && !c.user) throw new HttpError(401, 'login required');
    const config = await o.discover().catch(() => { throw new HttpError(502, 'cannot reach the sign-in provider'); });
    const id = randomBytes(16).toString('hex');
    const flow: Flow = { state: client.randomState(), nonce: client.randomNonce(), verifier: client.randomPKCECodeVerifier(), linkUserId: link ? c.user!.id : null, exp: Date.now() + 10 * 60_000 };
    for (const [k, f] of o.flows) if (f.exp < Date.now()) o.flows.delete(k);
    o.flows.set(id, flow);
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: o.cfg.publicUrl + '/api/auth/oidc/callback', scope: 'openid profile email groups',
      code_challenge: await client.calculatePKCECodeChallenge(flow.verifier), code_challenge_method: 'S256', state: flow.state, nonce: flow.nonce,
    });
    c.setCookie(`${FLOW_COOKIE}=${id}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=600`);
    return new Response(null, { status: 302, headers: { location: url.href } });
  }, true],
  ['GET', /^\/api\/auth\/oidc\/callback$/, async (c) => {
    const o = c.oidc;
    if (!o) throw new HttpError(404, 'OIDC is not set up');
    const id = /(?:^|; )oidc_flow=([^;]*)/.exec(c.req.headers.get('cookie') ?? '')?.[1] ?? '';
    const flow = o.flows.get(id);
    o.flows.delete(id); // a flow works once
    if (!flow || flow.exp < Date.now()) return refuse(c, 'That sign-in took too long or did not start here. Please try again.');
    let claims: Record<string, unknown>;
    try {
      const config = await o.discover();
      const tokens = await client.authorizationCodeGrant(config, new URL(o.cfg.publicUrl + c.url.pathname + c.url.search),
        { pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true });
      claims = { ...tokens.claims() };
      // Some providers keep groups or email out of the ID token; ask userinfo, then forget the access token.
      if (claims[o.cfg.groupsClaim] === undefined || claims.email === undefined)
        claims = { ...(await client.fetchUserInfo(config, tokens.access_token, claims.sub as string)), ...claims };
    } catch {
      return refuse(c, 'Sign-in failed. Please try again.');
    }
    return finish(c, o, claims, flow.linkUserId);
  }, true],
];

function finish(c: Ctx, o: Oidc, claims: Record<string, unknown>, linkUserId: number | null) {
  const { cfg } = o, db = c.db;
  const sub = String(claims.sub);
  const email = typeof claims.email === 'string' && claims.email ? claims.email.trim().toLowerCase() : null;
  const verified = claims.email_verified === true && !!email;
  const groups = ([] as unknown[]).concat(claims[cfg.groupsClaim] ?? []).map(String);
  const role = cfg.adminGroup && groups.includes(cfg.adminGroup) ? 'admin' : cfg.userGroup && groups.includes(cfg.userGroup) ? 'cook' : null;
  if (!role) return refuse(c, 'Your account is not allowed here. Ask the Admin to add you to the right group.');
  const matchValue = cfg.matchClaim === 'email' ? (verified ? email : null) : sub;
  if (!matchValue) return refuse(c, 'Your provider has not verified your email address, so you cannot sign in with it.');

  const byIdentity = db.prepare('SELECT user_id FROM oidc_identities WHERE issuer = ? AND match_value = ?').get(cfg.issuer, matchValue) as any;
  let userId: number;
  if (linkUserId !== null) {
    if (byIdentity && byIdentity.user_id !== linkUserId) return refuse(c, 'That provider account is already linked to another Cook.');
    if (!byIdentity && db.prepare('SELECT 1 FROM oidc_identities WHERE user_id = ?').get(linkUserId)) return refuse(c, 'You already have a provider account linked.');
    userId = linkUserId;
  } else if (byIdentity) userId = byIdentity.user_id;
  else {
    // Email matching: a Cook with this saved email and no linked account takes it over (verified email only, checked above)
    const byEmail = cfg.matchClaim === 'email' && db.prepare('SELECT id FROM users WHERE email = ? AND id NOT IN (SELECT user_id FROM oidc_identities)').get(matchValue) as any;
    userId = byEmail ? byEmail.id : newCook(c, claims, sub, role);
  }
  const user = db.prepare('SELECT removed, role FROM users WHERE id = ?').get(userId) as any;
  if (user.removed) return refuse(c, 'This account has been removed. Ask the Admin to restore it.');
  // shortcut: the provider cannot demote the last active Admin (it would lock everyone out); it is applied once another Admin exists
  const lastAdmin = user.role === 'admin' && role === 'cook' && (db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND removed = 0").get() as any).n <= 1;
  if (!lastAdmin) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
  db.prepare(`INSERT INTO oidc_identities (user_id, issuer, subject, match_value, email, name, groups, last_login) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET issuer = excluded.issuer, subject = excluded.subject, match_value = excluded.match_value, email = excluded.email,
    name = excluded.name, groups = excluded.groups, last_login = excluded.last_login`)
    .run(userId, cfg.issuer, sub, matchValue, email, typeof claims.name === 'string' ? claims.name : null, JSON.stringify(groups), new Date().toISOString());
  if (linkUserId === null) startSession(c, userId);
  return back(c, linkUserId === null ? '' : 'settings');
}

function newCook(c: Ctx, claims: Record<string, unknown>, sub: string, role: string) {
  const base = String(claims.preferred_username || claims.name || sub).trim() || sub;
  let name = base;
  for (let n = 2; c.db.prepare('SELECT 1 FROM users WHERE name = ?').get(name); n++) name = `${base} ${n}`;
  return Number(c.db.prepare('INSERT INTO users (name, password, role) VALUES (?, NULL, ?)').run(name, role).lastInsertRowid);
}
