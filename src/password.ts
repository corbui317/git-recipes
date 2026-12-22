import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { HttpError, bad } from './http.ts';

// For random secrets (invites, reset links, device codes, tokens), which are looked up by hash. Passwords use `hash` below.
export const sha = (t: string) => createHash('sha256').update(t).digest('hex');

const NEW = { N: 2 ** 15, r: 8, p: 1 };
const LEGACY = { N: 2 ** 14, r: 8, p: 1 }; // old hashes were `salt:hash` at Node's defaults
const derive = (pw: string, salt: string, o: typeof NEW) =>
  new Promise<Buffer>((ok, no) => scrypt(pw, salt, 32, { ...o, maxmem: 128 * o.N * o.r * 2 }, (e, k) => (e ? no(e) : ok(k))));

// At most 2 hashes run at once and 32 wait; beyond that the answer is 503, so a flood of sign-ins can't eat the CPU.
let running = 0;
const waiting: (() => void)[] = [];
async function queued<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) {
    if (waiting.length >= 32) throw new HttpError(503, 'the server is busy, try again in a moment');
    await new Promise<void>((r) => waiting.push(r)); // the finishing hash hands its slot over
  } else running++;
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}

export const hash = (pw: string) => queued(async () => {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${NEW.N}$${NEW.r}$${NEW.p}$${salt}$${(await derive(pw, salt, NEW)).toString('hex')}`;
});

// `rehash` is true when the stored hash uses older parameters: store a fresh one after a good sign-in.
export const check = (pw: string, stored: string) => queued(async () => {
  const parts = stored.split('$');
  const modern = parts[0] === 'scrypt';
  const [salt, h] = modern ? [parts[4], parts[5]] : stored.split(':');
  const o = modern ? { N: +parts[1], r: +parts[2], p: +parts[3] } : LEGACY;
  const ok = timingSafeEqual(await derive(pw, salt, o), Buffer.from(h, 'hex'));
  return { ok, rehash: ok && (o.N !== NEW.N || o.r !== NEW.r || o.p !== NEW.p) };
});

// Checked when the name is unknown, so a wrong name costs as much as a wrong password.
let dummy: Promise<string> | undefined;
export const checkDummy = async (pw: string) => { await check(pw, await (dummy ??= hash('dummy-password'))); };

const COMMON = new Set(`password123 password12 password1234 passw0rd12 1234567890 12345678910 0123456789 qwertyuiop 1q2w3e4r5t
  asdfghjkl1 abcdefghij abcd123456 1111111111 0000000000 1234512345 iloveyou12 iloveyou123 letmein123 welcome123 changeme123
  administrator admin12345 qwerty12345 qwerty1234 qwertyuiop1 trustno1234 football123 baseball123 superman123 monkey12345
  dragon12345 master12345 sunshine123 princess123 whatever123 123456789a a123456789 1qaz2wsx3e password!1 p@ssw0rd123`.split(/\s+/));

// For new passwords only (sign-up, change, reset): old ones keep working.
export function checkPolicy(pw: unknown): string {
  if (typeof pw !== 'string') throw bad('password required');
  if (pw.length < 10 || pw.length > 256) throw bad('password must be 10 to 256 characters');
  if (COMMON.has(pw.toLowerCase()) || /^(.)\1+$/.test(pw)) throw bad('that password is too common, pick another');
  return pw;
}
