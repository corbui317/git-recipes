// Passkeys (WebAuthn): sign in without a password, up to 20 per Cook, plus one-time device codes to add a passkey on a new phone.
// Adding or removing a passkey, or making a device code, needs fresh proof (a passkey prompt or the current password).
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { HttpError, LIMIT, text } from './http.ts';
import type { Ctx, Route } from './app.ts';
import { tx } from './db.ts';
import { check } from './password.ts';
import { ipKey } from './throttle.ts';
import { startSession, passwordLoginOn, signupGate, freeName, createCook } from './auth.ts';

const PER_ADDRESS = 10, MAX_PASSKEYS = 20, CODE_MS = 10 * 60_000, FLOW_MS = 5 * 60_000, MAX_FLOWS = 2000;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 letters and digits with no look-alikes: 12 of them are 60 bits

// The relying party comes from PUBLIC_URL (ORIGIN and RP_ID override). Browsers only allow passkeys on https (or localhost).
export function rpOf(env: Ctx['env']) {
  try {
    const o = new URL(env.ORIGIN || env.PUBLIC_URL || '');
    return o.protocol === 'https:' || o.hostname === 'localhost' ? { id: env.RP_ID || o.hostname, origin: o.origin } : null;
  } catch { return null; }
}
const rpFor = (c: Ctx) => rpOf(c.env) ?? (() => { throw new HttpError(409, 'passkeys need PUBLIC_URL set to an https address'); })();

// shortcut: memory only, so a restart drops pending flows and a second instance would not see them; move them to the database if the app ever runs as more than one.
// One-shot challenges (one instance, ADR 0001). Each is single use, bound to what it was made for, and gone after 5 minutes.
type Flow = { kind: 'reg' | 'proof' | 'login' | 'signup' | 'device'; challenge: string; user?: number; data?: any };
export type Flows = ReturnType<typeof makeFlows>;
export function makeFlows() {
  const m = new Map<string, Flow & { exp: number; from: string }>();
  return {
    // At most PER_ADDRESS pending per address, so one visitor can't use up the shared room (the 2000 cap is the backstop).
    put(f: Flow, ip: string) {
      const t = Date.now(), from = ipKey(ip);
      let mine = 0;
      for (const [k, v] of m) { if (v.exp < t) m.delete(k); else if (v.from === from) mine++; }
      if (mine >= PER_ADDRESS) throw new HttpError(429, 'too many passkey steps pending from this address: wait a few minutes');
      if (m.size >= MAX_FLOWS) throw new HttpError(429, 'too many sign-ins in progress: try again in a minute');
      const id = randomBytes(16).toString('hex');
      m.set(id, { ...f, exp: t + FLOW_MS, from });
      return id;
    },
    take(id: unknown, kind: Flow['kind'], user?: number) {
      const f = typeof id === 'string' ? m.get(id) : undefined;
      if (typeof id === 'string') m.delete(id);
      if (!f || f.kind !== kind || f.exp < Date.now() || f.user !== user) throw new HttpError(400, 'that step expired: start again');
      return f;
    },
  };
}

const list = (db: Ctx['db'], userId: number) => (db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(userId) as any[])
  .map((p) => ({ id: p.id, transports: p.transports ? JSON.parse(p.transports) : undefined }));

async function regOptions(c: Ctx, userId: number, userName: string, userID: Uint8Array<ArrayBuffer>) {
  return generateRegistrationOptions({
    rpName: 'Git Recipes', rpID: rpFor(c).id, userName, userID, excludeCredentials: list(c.db, userId),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
}

async function checkRegistration(c: Ctx, flow: Flow, response: any) {
  const rp = rpFor(c);
  try {
    const v = await verifyRegistrationResponse({ response, expectedChallenge: flow.challenge, expectedOrigin: rp.origin, expectedRPID: rp.id, requireUserVerification: false });
    if (v.verified) return v.registrationInfo.credential;
  } catch {}
  throw new HttpError(400, 'the passkey could not be verified');
}

// Throws on a duplicate (the same authenticator twice) or a 21st passkey. Synchronous, so the count and insert can't interleave; callers may wrap it in a transaction.
function addPasskey(db: Ctx['db'], userId: number, cred: { id: string; publicKey: Uint8Array; counter: number; transports?: string[] }, name: unknown) {
  const n = text(typeof name === 'string' && name.trim() ? name : 'Passkey', LIMIT.name, 'name');
  if ((db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id = ?').get(userId) as any).n >= MAX_PASSKEYS) throw new HttpError(409, `at most ${MAX_PASSKEYS} passkeys`);
  try {
    db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(cred.id, userId, cred.publicKey, cred.counter, cred.transports ? JSON.stringify(cred.transports) : null, n, new Date().toISOString());
  } catch (e: any) { if (/UNIQUE/.test(e?.message)) throw new HttpError(409, 'that passkey is already registered'); throw e; }
}

// Verifies a sign-in assertion against a stored passkey and moves its counter. `only` restricts it to one Cook's passkeys.
async function checkAssertion(c: Ctx, flow: Flow, response: any, only?: number, log = false) {
  const row = typeof response?.id === 'string'
    ? c.db.prepare('SELECT p.*, u.removed FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?').get(response.id) as any : null;
  const deny = (why: string) => { if (log) c.audit('auth.login.fail', { target: row?.user_id, detail: { method: 'passkey', why } }); return new HttpError(401, 'that passkey was not accepted'); };
  if (!row || row.removed || (only !== undefined && row.user_id !== only)) throw deny('unknown');
  const rp = rpFor(c);
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: flow.challenge, expectedOrigin: rp.origin, expectedRPID: rp.id, requireUserVerification: false,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
    });
    if (!v.verified) throw new Error('not verified');
    c.db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(v.authenticationInfo.newCounter, new Date().toISOString(), row.id);
  } catch { throw deny('bad signature'); }
  return row.user_id as number;
}

type Action = 'add' | 'remove' | 'device';
const ACTIONS = ['add', 'remove', 'device'];
// Fresh proof for the Cook in this session: `{ password }` or `{ flow, response }` from POST /api/passkeys/proof-options.
async function requireFresh(c: Ctx, proof: any, action: Action) {
  const id = c.user!.id, acct = `u:${id}`;
  const refuse = () => { c.audit('auth.proof.fail'); return new HttpError(403, 'confirm it is you first: use a passkey or your current password'); };
  if (typeof proof?.password === 'string') {
    c.throttle.gate(c.ip, acct);
    const u = c.db.prepare('SELECT password, role FROM users WHERE id = ?').get(id) as any;
    const usable = u.password && (passwordLoginOn(c) || u.role === 'admin');
    if (!usable || !(await check(proof.password.slice(0, 256), u.password)).ok) { c.throttle.fail(c.ip, acct); throw refuse(); }
    c.throttle.ok(acct);
  } else if (proof?.flow) {
    try {
      const f = c.flows.take(proof.flow, 'proof', id);
      if (f.data?.action !== action) throw 0; // a prompt made for one action can't be spent on another
      await checkAssertion(c, f, proof.response, id);
    } catch { throw refuse(); }
  } else throw refuse();
}

// How many ways in a Cook has: passkeys, a usable password, a linked provider account.
function waysIn(c: Ctx, userId: number) {
  const u = c.db.prepare('SELECT password, role FROM users WHERE id = ?').get(userId) as any;
  const n = (q: string) => (c.db.prepare(q).get(userId) as any).n as number;
  return n('SELECT COUNT(*) n FROM passkeys WHERE user_id = ?') + (u.password && (passwordLoginOn(c) || u.role === 'admin') ? 1 : 0)
    + (c.oidc ? n('SELECT COUNT(*) n FROM oidc_identities WHERE user_id = ?') : 0);
}

const normalise = (code: unknown) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const idParam = (c: Ctx) => c.params[0];
const owned = (c: Ctx) => c.db.prepare('SELECT id FROM passkeys WHERE id = ? AND user_id = ?').get(idParam(c), c.user!.id) ?? (() => { throw new HttpError(404, 'passkey not found'); })();

export const passkeyRoutes: Route[] = [
  ['GET', /^\/api\/passkeys$/, (c) => (c.db.prepare('SELECT id, name, created_at createdAt, last_used_at lastUsedAt FROM passkeys WHERE user_id = ? ORDER BY created_at, id').all(c.user!.id))],
  ['POST', /^\/api\/passkeys\/proof-options$/, async (c) => {
    const action = c.body.action;
    if (!ACTIONS.includes(action)) throw new HttpError(400, `action must be one of ${ACTIONS.join(', ')}`);
    const allowCredentials = list(c.db, c.user!.id);
    if (!allowCredentials.length) throw new HttpError(409, 'you have no passkey yet: use your password');
    const options = await generateAuthenticationOptions({ rpID: rpFor(c).id, allowCredentials, userVerification: 'preferred' });
    return { options, flow: c.flows.put({ kind: 'proof', challenge: options.challenge, user: c.user!.id, data: { action } }, c.ip) };
  }],
  ['POST', /^\/api\/passkeys\/register-options$/, async (c) => {
    if (list(c.db, c.user!.id).length >= MAX_PASSKEYS) throw new HttpError(409, `at most ${MAX_PASSKEYS} passkeys`);
    const options = await regOptions(c, c.user!.id, c.user!.name, new TextEncoder().encode(`user-${c.user!.id}`));
    return { options, flow: c.flows.put({ kind: 'reg', challenge: options.challenge, user: c.user!.id }, c.ip) };
  }],
  ['POST', /^\/api\/passkeys$/, async (c) => {
    const { flow, response, name, proof } = c.body;
    await requireFresh(c, proof, 'add');
    addPasskey(c.db, c.user!.id, await checkRegistration(c, c.flows.take(flow, 'reg', c.user!.id), response), name);
    c.audit('auth.passkey.add');
    return { __status: 201 };
  }],
  ['PATCH', /^\/api\/passkeys\/([\w-]+)$/, (c) => {
    owned(c);
    c.db.prepare('UPDATE passkeys SET name = ? WHERE id = ?').run(text(c.body.name, LIMIT.name, 'name'), idParam(c));
  }],
  // A POST, not a DELETE, because the fresh proof travels in the body.
  ['POST', /^\/api\/passkeys\/([\w-]+)\/remove$/, async (c) => {
    owned(c);
    await requireFresh(c, c.body.proof, 'remove');
    tx(c.db, () => {
      if (waysIn(c, c.user!.id) <= 1) throw new HttpError(409, 'this is your last way to sign in: add another first');
      c.db.prepare('DELETE FROM passkeys WHERE id = ?').run(idParam(c));
    });
    c.audit('auth.passkey.remove');
  }],
  ['POST', /^\/api\/passkeys\/device-code$/, async (c) => {
    await requireFresh(c, c.body.proof, 'device');
    const code = Array.from({ length: 12 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    const expiresAt = Date.now() + CODE_MS;
    c.db.prepare('INSERT OR REPLACE INTO device_codes (user_id, code_hash, expires_at) VALUES (?,?,?)').run(c.user!.id, sha(code), expiresAt);
    c.audit('auth.device.create');
    return { code: code.match(/.{4}/g)!.join('-'), expiresAt: new Date(expiresAt).toISOString(), __status: 201 };
  }],

  // Sign in with any passkey on the device (no name needed).
  ['POST', /^\/api\/auth\/passkey\/options$/, async (c) => {
    const options = await generateAuthenticationOptions({ rpID: rpFor(c).id, userVerification: 'preferred' });
    return { options, flow: c.flows.put({ kind: 'login', challenge: options.challenge }, c.ip) };
  }, true],
  ['POST', /^\/api\/auth\/passkey\/login$/, async (c) => {
    const id = await checkAssertion(c, c.flows.take(c.body.flow, 'login'), c.body.response, undefined, true);
    const u = c.db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(id) as any;
    startSession(c, id);
    c.audit('auth.login.ok', { actor: id, detail: { method: 'passkey' } });
    return u;
  }, true],

  // Sign up with a passkey instead of a password: same invite rule (the first Cook needs none).
  ['POST', /^\/api\/auth\/passkey\/signup-options$/, async (c) => {
    const { name, invite } = c.body;
    signupGate(c, invite);
    const n = freeName(c, name);
    const options = await regOptions(c, 0, n, randomBytes(16)); // the handle is only a label: sign-in finds the Cook by credential id
    return { options, flow: c.flows.put({ kind: 'signup', challenge: options.challenge, data: { name: n, invite } }, c.ip) };
  }, true],
  ['POST', /^\/api\/auth\/passkey\/signup$/, async (c) => {
    const f = c.flows.take(c.body.flow, 'signup');
    const cred = await checkRegistration(c, f, c.body.response);
    const { id, role } = createCook(c, f.data.name, null, f.data.invite, (uid) => addPasskey(c.db, uid, cred, c.body.passkeyName));
    startSession(c, id);
    c.audit('auth.signup', { actor: id, detail: { role, method: 'passkey' } });
    return { id, name: f.data.name, role, __status: 201 };
  }, true],

  // A device code only registers a passkey. It never opens a session: sign in with that passkey afterwards.
  ['POST', /^\/api\/auth\/device-code\/options$/, async (c) => {
    c.throttle.gate(c.ip);
    const hash = sha(normalise(c.body.code));
    const u = c.db.prepare('SELECT u.id, u.name FROM device_codes d JOIN users u ON u.id = d.user_id WHERE d.code_hash = ? AND d.expires_at > ? AND u.removed = 0').get(hash, Date.now()) as any;
    if (!u) { c.throttle.fail(c.ip); c.audit('auth.device.fail'); throw new HttpError(404, 'that code is wrong or has expired'); }
    const options = await regOptions(c, u.id, u.name, new TextEncoder().encode(`user-${u.id}`));
    return { options, flow: c.flows.put({ kind: 'device', challenge: options.challenge, data: { user: u.id, hash } }, c.ip) };
  }, true],
  ['POST', /^\/api\/auth\/device-code\/redeem$/, async (c) => {
    const f = c.flows.take(c.body.flow, 'device');
    const cred = await checkRegistration(c, f, c.body.response);
    tx(c.db, () => {
      if (!c.db.prepare('DELETE FROM device_codes WHERE user_id = ? AND code_hash = ? AND expires_at > ?').run(f.data.user, f.data.hash, Date.now()).changes)
        throw new HttpError(404, 'that code is wrong or has expired');
      addPasskey(c.db, f.data.user, cred, c.body.name);
    });
    c.audit('auth.passkey.add', { actor: f.data.user, detail: { via: 'device code' } });
    return { __status: 201 };
  }, true],
];
