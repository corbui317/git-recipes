// Sessions are signed cookies: `<uid>:<expiry ms>:<session_version>.<hmac>`. Nothing is stored per session;
// bumping users.session_version ends every session of that Cook at once.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// data/secret: deleting it signs everyone out (an instance-wide reset).
export function loadSecret(dir: string): Buffer {
  const f = join(dir, 'secret');
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const hex = readFileSync(f, 'utf8').trim();
  // Buffer.from stops quietly at the first bad character, so a damaged file would sign with a short or empty key.
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`${f} is damaged: it must hold 64 hex characters. Deleting it makes a new one and signs everyone out.`);
  return Buffer.from(hex, 'hex');
}

const mac = (secret: Buffer, body: string) => createHmac('sha256', secret).update(body).digest('hex');
export const sign = (secret: Buffer, uid: number, exp: number, ver: number) => {
  const body = `${uid}:${exp}:${ver}`;
  return `${body}.${mac(secret, body)}`;
};

export function verify(secret: Buffer, value: string, now = Date.now()) {
  const i = value.lastIndexOf('.');
  const body = value.slice(0, i), tag = value.slice(i + 1);
  const want = mac(secret, body);
  if (i < 0 || tag.length !== want.length || !timingSafeEqual(Buffer.from(tag), Buffer.from(want))) return null;
  const [uid, exp, ver] = body.split(':').map(Number);
  return exp > now ? { uid, ver } : null;
}

// `__Host-sid` (host-only, Secure) on https, `sid` otherwise. On https only `__Host-sid` is read: another app on the same host can plant a plain `sid`.
// A name sent twice with different values is refused outright (someone may be planting one).
export function sessionFrom(secret: Buffer, cookieHeader: string, secure = false) {
  const seen: Record<string, Set<string>> = { '__Host-sid': new Set(), sid: new Set() };
  for (const part of cookieHeader.split(/;\s*/)) {
    const m = /^(__Host-sid|sid)=(.*)$/.exec(part);
    if (m) seen[m[1]].add(m[2]);
  }
  if (seen['__Host-sid'].size > 1 || seen.sid.size > 1) return null;
  const v = [...seen['__Host-sid'], ...(secure ? [] : seen.sid)][0];
  return v ? verify(secret, v) : null;
}
export const cookieName = (secure: boolean) => (secure ? '__Host-sid' : 'sid');
