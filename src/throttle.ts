import { HttpError } from './http.ts';

// In-memory, per process (one instance, ADR 0001). Numbers follow openGym.
type Pause = { fails: number; until: number; last: number };
export type Throttle = ReturnType<typeof makeThrottle>;

// IPv6 addresses count per /64, and IPv4-mapped ones as IPv4.
export function ipKey(ip: string) {
  ip = ip.replace(/^::ffff:/i, '');
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export function makeThrottle(now = () => Date.now()) {
  const windows = new Map<string, { start: number; n: number }>();
  const ips = new Map<string, Pause>(), accts = new Map<string, Pause>();
  const prune = () => {
    const t = now();
    for (const m of [ips, accts]) if (m.size > 10_000) for (const [k, v] of m) if (v.until < t && t - v.last > 3_600_000) m.delete(k);
    if (windows.size > 10_000) for (const [k, v] of windows) if (t - v.start > 60_000) windows.delete(k);
  };
  const locked = (what: string, p?: Pause) => {
    if (p && p.until > now()) {
      const s = Math.ceil((p.until - now()) / 1000);
      throw new HttpError(429, `too many wrong tries on ${what}: wait ${s} seconds`, { retryAfter: s });
    }
  };
  // Call before checking a password or code: 60 requests a minute per address, then any active pause.
  const gate = (ip: string, acct?: string) => {
    prune();
    const k = ipKey(ip), t = now();
    const w = windows.get(k);
    if (!w || t - w.start >= 60_000) windows.set(k, { start: t, n: 1 });
    else if (++w.n > 60) throw new HttpError(429, 'too many requests: wait a minute', { retryAfter: Math.ceil((w.start + 60_000 - t) / 1000) });
    locked('this address', ips.get(k));
    if (acct) locked('this account', accts.get(acct));
  };
  const bump = (m: Map<string, Pause>, k: string, free: number, base: number, cap: number) => {
    const t = now(), p = m.get(k) ?? { fails: 0, until: 0, last: t };
    if (t - p.last > 3_600_000) p.fails = 0; // forgotten after an hour of quiet
    p.fails++; p.last = t;
    if (p.fails > free) p.until = t + Math.min(cap, base * 2 ** (p.fails - free - 1));
    m.set(k, p);
  };
  // A wrong password or code: from the 21st per address (30 s, doubling to 15 min); from the 5th per account (1 min, doubling to 1 h).
  const fail = (ip: string, acct?: string) => {
    bump(ips, ipKey(ip), 20, 30_000, 900_000);
    if (acct) bump(accts, acct, 4, 60_000, 3_600_000);
  };
  const ok = (acct: string) => { accts.delete(acct); };
  return { gate, fail, ok };
}
