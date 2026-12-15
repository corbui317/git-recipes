import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// A tiny in-process identity provider: discovery, JWKS, authorize (driven by the test), token and userinfo.
// It is handed to the app as its `net.fetch`, so no test touches a real network.
export const ISSUER = 'https://idp.test';
export const CLIENT_ID = 'git-recipes';
export const CLIENT_SECRET = 'shh-secret';
export const PUBLIC_URL = 'https://recipes.test';

export type Person = { sub: string; preferred_username?: string; name?: string; email?: string; email_verified?: boolean; groups?: string[] };

const b64 = (x: Buffer | string) => Buffer.from(x).toString('base64url');

export function fakeProvider() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { person: Person; nonce: string; challenge: string }>();
  const tokens = new Map<string, Person>();
  const issued: string[] = []; // every token the provider handed out, so tests can look for them in the database
  const idToken = (p: Person, nonce: string) => {
    const now = Math.floor(Date.now() / 1000);
    const head = b64(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
    const body = b64(JSON.stringify({ iss: ISSUER, aud: CLIENT_ID, iat: now, exp: now + 300, nonce, ...p }));
    return `${head}.${body}.${b64(sign('sha256', Buffer.from(`${head}.${body}`), privateKey))}`;
  };
  const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

  const fetch = async (input: any, init?: any) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (url.pathname === '/.well-known/openid-configuration') return json({
      issuer: ISSUER, authorization_endpoint: ISSUER + '/authorize', token_endpoint: ISSUER + '/token', jwks_uri: ISSUER + '/jwks',
      userinfo_endpoint: ISSUER + '/userinfo', response_types_supported: ['code'], subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic'],
    });
    if (url.pathname === '/jwks') return json({ keys: [jwk] });
    if (url.pathname === '/token') {
      const form = new URLSearchParams(String(init?.body));
      // the client id and secret arrive form-encoded inside Basic auth (RFC 6749 2.3.1)
      const auth = Buffer.from((new Headers(init?.headers).get('authorization') ?? '').replace('Basic ', ''), 'base64').toString().split(':').map((x) => decodeURIComponent(x.replace(/\+/g, ' '))).join(':');
      const entry = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const pkce = entry && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === entry.challenge;
      if (!entry || !pkce || auth !== `${CLIENT_ID}:${CLIENT_SECRET}`) return new Response('{"error":"invalid_grant"}', { status: 400, headers: { 'content-type': 'application/json' } });
      const access = 'at-' + randomBytes(8).toString('hex'), id = idToken(entry.person, entry.nonce);
      tokens.set(access, entry.person);
      issued.push(access, id);
      return json({ access_token: access, token_type: 'Bearer', expires_in: 300, id_token: id });
    }
    if (url.pathname === '/userinfo') {
      const p = tokens.get((new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', ''));
      return p ? json(p) : new Response('{}', { status: 401 });
    }
    return new Response('not found', { status: 404 });
  };

  // Plays the part of the browser at the provider: takes the redirect from /start and gives back the callback address.
  const approve = (authorizeUrl: string, person: Person, tweak: { state?: string } = {}) => {
    const u = new URL(authorizeUrl), q = u.searchParams;
    const code = randomBytes(8).toString('hex');
    codes.set(code, { person, nonce: q.get('nonce')!, challenge: q.get('code_challenge')! });
    const cb = new URL(q.get('redirect_uri')!);
    cb.searchParams.set('code', code); cb.searchParams.set('state', tweak.state ?? q.get('state')!);
    return cb.pathname + cb.search;
  };
  return { fetch: fetch as typeof globalThis.fetch, approve, issued };
}

export const oidcEnv = (extra: Record<string, string> = {}) => ({
  PUBLIC_URL, OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: CLIENT_ID, OIDC_CLIENT_SECRET: CLIENT_SECRET, OIDC_LABEL: 'Authentik',
  OIDC_ADMIN_GROUP: 'recipes-admins', OIDC_USER_GROUP: 'recipes-users', ...extra,
});
