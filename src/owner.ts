import type { DatabaseSync } from 'node:sqlite';
import { makeResetLink } from './auth.ts';
import { HttpError } from './http.ts';
import { record } from './audit.ts';

const USAGE = `usage: cli.ts <command>
  list                 every Cook: id, name, role, removed, sign-in
  reset <name>         print a one-hour, one-use password reset link
  make-admin <name>    make a Cook an Admin
  restore <name>       bring back a removed Cook`;

// The owner's shell tool, as a function so tests can call it. Never takes a password.
export function runOwner(db: DatabaseSync, argv: string[], env: Record<string, string | undefined>): { out: string; code: number } {
  const [cmd, name, ...extra] = argv;
  const fail = (m: string) => ({ out: m, code: 1 });
  if (cmd === 'list' && !name) {
    const rows = db.prepare(`SELECT id, name, role, removed, password IS NOT NULL pw, EXISTS (SELECT 1 FROM passkeys WHERE user_id = users.id) pk, EXISTS (SELECT 1 FROM oidc_identities WHERE user_id = users.id) oidc FROM users ORDER BY id`).all() as any[];
    return { out: ['id\tname\trole\tremoved\tsign-in', ...rows.map((u) => [u.id, u.name, u.role, u.removed ? 'yes' : 'no', [u.pw && 'password', u.pk && 'passkey', u.oidc && 'oidc'].filter(Boolean).join('+') || 'none'].join('\t'))].join('\n'), code: 0 };
  }
  if (!['reset', 'make-admin', 'restore'].includes(cmd) || !name || extra.length) return fail(USAGE);
  const u = db.prepare('SELECT id, role, EXISTS (SELECT 1 FROM oidc_identities WHERE user_id = users.id) oidc FROM users WHERE lower(name) = lower(?)').get(name) as any;
  if (!u) return fail(`cook not found: ${name}`);
  if (cmd === 'restore') {
    db.prepare('UPDATE users SET removed = 0 WHERE id = ?').run(u.id);
    record(db, env, 'owner.restore', { target: u.id });
    return { out: `restored ${name}`, code: 0 };
  }
  if (cmd === 'make-admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u.id);
    record(db, env, 'owner.make_admin', { target: u.id });
    return { out: `${name} is now an Admin` + (u.oidc ? '\nwarning: this Cook signs in with OIDC, so their role is set again from the provider groups on their next sign-in' : ''), code: 0 };
  }
  try {
    const path = `/#reset=${makeResetLink(db, u.id)}`;
    record(db, env, 'owner.reset', { target: u.id });
    const base = env.PUBLIC_URL?.replace(/\/+$/, '');
    return { out: base ? base + path : `${path}\nPUBLIC_URL is not set: put the server address in front, for example http://100.84.52.70:3000`, code: 0 };
  } catch (e) {
    if (e instanceof HttpError) return fail(e.message);
    throw e;
  }
}
