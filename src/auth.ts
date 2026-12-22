import { createHash, randomBytes } from 'node:crypto';
import { HttpError, LIMIT, text } from './http.ts';
import type { Ctx, Route } from './app.ts';
import { tx } from './db.ts';
import { hash, check, checkDummy, checkPolicy } from './password.ts';
import { sign, cookieName } from './session.ts';
import { maskEmail } from './audit.ts';
import { rpOf } from './passkeys.ts';

export function startSession({ db, setCookie, session }: Ctx, userId: number) {
  const { session_version } = db.prepare('SELECT session_version FROM users WHERE id = ?').get(userId) as any;
  const exp = Date.now() + session.days * 86_400_000;
  setCookie(`${cookieName(session.secure)}=${sign(session.secret, userId, exp, session_version)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session.days * 86_400}`);
}
// Ends every session of a Cook (sign out everywhere, a new password, removal).
export const endSessions = (db: Ctx['db'], userId: number) => {
  db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(userId);
  db.prepare('DELETE FROM device_codes WHERE user_id = ?').run(userId); // a device code dies with the sessions
};
const clearCookies = (c: Ctx) => ['__Host-sid', 'sid'].forEach((n) => c.setCookie(`${n}=; Path=/; Max-Age=0`));
const taken = (e: any): never => { if (/UNIQUE/.test(e?.message)) throw new HttpError(409, 'name taken'); throw e; };
const INVITE_MS = 7 * 86_400_000;

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const RESET_MS = 60 * 60 * 1000;

// Shared by the owner CLI and Settings. Replaces any older link for that Cook.
export function makeResetLink(db: Ctx['db'], userId: number) {
  const u = db.prepare('SELECT removed FROM users WHERE id = ?').get(userId) as any;
  if (!u) throw new HttpError(404, 'cook not found');
  if (u.removed) throw new HttpError(409, 'restore them first');
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT OR REPLACE INTO reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(userId, sha(token), Date.now() + RESET_MS);
  return token;
}

// A wrong link counts against the sender's address like a wrong password does.
const resetTarget = (c: Ctx, token: string) => {
  c.throttle.gate(c.ip);
  const u = c.db.prepare('SELECT u.id, u.name, u.role FROM reset_tokens r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.expires_at > ? AND u.removed = 0').get(sha(token), Date.now()) as any;
  if (!u) { c.throttle.fail(c.ip); c.audit('auth.reset.fail'); throw new HttpError(404, 'this reset link is invalid or has expired'); }
  return u as { id: number; name: string; role: string };
};

// Sign-up needs an invite, except for the very first Cook. A wrong invite counts against the sender's address.
const noCooks = (db: Ctx['db']) => (db.prepare('SELECT COUNT(*) n FROM users').get() as any).n === 0;
export function signupGate(c: Ctx, invite: unknown) {
  c.throttle.gate(c.ip);
  const ok = typeof invite === 'string' && c.db.prepare('SELECT 1 FROM invites WHERE token_hash = ? AND used_by IS NULL AND expires_at > ?').get(sha(invite), Date.now());
  if (!noCooks(c.db) && !ok) {
    c.throttle.fail(c.ip);
    c.audit('auth.invite.fail');
    throw new HttpError(403, 'signup is closed: an invite is required');
  }
}
export function freeName(c: Ctx, name: unknown) {
  const n = text(name, LIMIT.name, 'name');
  if (c.db.prepare('SELECT 1 FROM users WHERE lower(name) = lower(?)').get(n)) throw new HttpError(409, 'name taken');
  return n;
}
// Makes the Cook and spends the invite in one transaction. `extra` runs inside it (a passkey, say). pw is null for a passkey-only Cook.
export function createCook(c: Ctx, n: string, pw: string | null, invite: unknown, extra?: (id: number) => void) {
  try {
    return tx(c.db, () => {
      const isFirst = noCooks(c.db); // checked again: another sign-up may have run while the password was hashing
      if (!isFirst && !c.db.prepare('UPDATE invites SET used_by = 0 WHERE token_hash = ? AND used_by IS NULL AND expires_at > ?').run(sha(String(invite)), Date.now()).changes)
        throw new HttpError(403, 'signup is closed: an invite is required');
      const role = isFirst ? 'admin' : 'cook';
      const id = Number(c.db.prepare('INSERT INTO users (name, password, role) VALUES (?, ?, ?)').run(n, pw, role).lastInsertRowid);
      if (!isFirst) c.db.prepare('UPDATE invites SET used_by = ? WHERE token_hash = ?').run(id, sha(String(invite)));
      extra?.(id);
      return { id, role };
    });
  } catch (e) { return taken(e); }
}

const me = (c: Ctx) => {
  const u = c.db.prepare('SELECT id, name, role, theme, email, password IS NOT NULL AS hasPassword FROM users WHERE id = ?').get(c.user!.id) as any;
  const l = c.db.prepare('SELECT email, name, last_login lastLogin FROM oidc_identities WHERE user_id = ?').get(c.user!.id) as any;
  return { ...u, hasPassword: !!u.hasPassword, oidc: { configured: !!c.oidc, label: c.oidc?.cfg.label ?? null, linked: l ? { ...l } : null } };
};

// The Admin switch hides password sign-in for Cooks; Admins can always use their password.
export const passwordLoginOn = (c: Ctx) => (c.db.prepare("SELECT value FROM settings WHERE key = 'password_login'").get() as any)?.value !== 'off';
export const activeAdmins = (db: Ctx['db']) => (db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND removed = 0").get() as any).n as number;

export const requireAdmin = (c: Ctx) => {
  if (c.user!.role !== 'admin') throw new HttpError(403, 'admin only');
};

export const authRoutes: Route[] = [
  ['POST', /^\/api\/signup$/, async (c) => {
    const { name, password, invite } = c.body;
    if (typeof name !== 'string' || typeof password !== 'string' || !name || !password) throw new HttpError(400, 'name and password required');
    signupGate(c, invite);
    const n = freeName(c, name);
    const { id, role } = createCook(c, n, await hash(checkPolicy(password)), invite);
    startSession(c, id);
    c.audit('auth.signup', { actor: id, detail: { role } });
    return { id, name: n, role, __status: 201 };
  }, true],
  ['POST', /^\/api\/login$/, async (c) => {
    const { name, password } = c.body;
    if (typeof name !== 'string' || typeof password !== 'string') throw new HttpError(400, 'name and password required');
    const folded = name.trim().toLowerCase();
    const u = c.db.prepare('SELECT * FROM users WHERE lower(name) = ? AND removed = 0').get(folded) as any;
    // An unknown name is throttled under the name as typed, so locking never shows which names exist.
    const acct = u ? `u:${u.id}` : `n:${folded.slice(0, 80)}`;
    try { c.throttle.gate(c.ip, acct); } catch (e) { c.audit('auth.login.locked', { target: u?.id, detail: { name: folded.slice(0, LIMIT.name) } }); throw e; }
    // A name with no password still costs a hash, so timing never tells which names exist.
    const r = u?.password ? await check(password.slice(0, 256), u.password) : (await checkDummy(password.slice(0, 256)), { ok: false, rehash: false });
    if (!r.ok) {
      c.throttle.fail(c.ip, acct);
      c.audit('auth.login.fail', { target: u?.id, detail: { name: folded.slice(0, LIMIT.name) } });
      throw new HttpError(401, 'wrong name or password');
    }
    // checked after the password so a wrong guess never tells which names exist
    if (!passwordLoginOn(c) && u.role !== 'admin') throw new HttpError(403, 'password sign-in is turned off on this server');
    c.throttle.ok(acct);
    if (r.rehash) c.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hash(password), u.id);
    startSession(c, u.id);
    c.audit('auth.login.ok', { actor: u.id });
    return { id: u.id, name: u.name, role: u.role };
  }, true],
  ['POST', /^\/api\/logout$/, (c) => {
    clearCookies(c);
    if (c.user) c.audit('auth.logout');
  }, true],
  ['POST', /^\/api\/logout-all$/, (c) => {
    endSessions(c.db, c.user!.id);
    clearCookies(c);
    c.audit('auth.logout_all');
  }],
  ['GET', /^\/api\/me$/, (c) => me(c)],
  ['PATCH', /^\/api\/me$/, (c) => {
    const { name, email, theme } = c.body, id = c.user!.id;
    if (theme !== undefined) {
      if (!['light', 'dark', 'system'].includes(theme)) throw new HttpError(400, 'theme must be light, dark or system');
      c.db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, id);
    }
    if (name !== undefined) {
      const n = text(name, LIMIT.name, 'name');
      if (c.db.prepare('SELECT 1 FROM users WHERE lower(name) = lower(?) AND id != ?').get(n, id)) throw new HttpError(409, 'name taken');
      c.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(n, id);
    }
    if (email !== undefined) {
      const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (e && !/^[^@\s]+@[^@\s]+$/.test(e)) throw new HttpError(400, 'that is not an email address');
      if (e && c.db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(e, id)) throw new HttpError(409, 'email taken');
      c.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(e || null, id);
      c.audit('auth.email.change', { detail: { email: e ? maskEmail(e) : null } });
    }
    return me(c);
  }],
  ['POST', /^\/api\/me\/password$/, async (c) => {
    const { current, next } = c.body;
    const id = c.user!.id, acct = `u:${id}`;
    const u = c.db.prepare('SELECT password FROM users WHERE id = ?').get(id) as any;
    if (!u.password) throw new HttpError(400, 'this account signs in with the provider and has no password');
    c.throttle.gate(c.ip, acct);
    checkPolicy(next);
    if (typeof current !== 'string' || !(await check(current.slice(0, 256), u.password)).ok) {
      c.throttle.fail(c.ip, acct);
      c.audit('auth.password.fail');
      throw new HttpError(403, 'current password is wrong');
    }
    c.throttle.ok(acct);
    c.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hash(next), id);
    endSessions(c.db, id); // every other session ends; this one gets a fresh cookie
    startSession(c, id);
    c.audit('auth.password.change');
  }],
  ['POST', /^\/api\/invites$/, (c) => {
    requireAdmin(c);
    const token = randomBytes(12).toString('hex');
    c.db.prepare('INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)').run(sha(token), Date.now() + INVITE_MS);
    c.audit('admin.invite.create');
    return { token, link: `/#invite=${token}`, __status: 201 };
  }],
  ['POST', /^\/api\/users\/(\d+)\/reset$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]);
    if (id === c.user!.id) throw new HttpError(400, 'use Change password');
    const token = makeResetLink(c.db, id);
    c.audit('admin.reset.create', { target: id });
    return { token, link: `/#reset=${token}`, __status: 201 };
  }],
  ['GET', /^\/api\/reset\/([0-9a-f]+)$/, (c) => ({ name: resetTarget(c, c.params[0]).name }), true],
  ['POST', /^\/api\/reset\/([0-9a-f]+)$/, async (c) => {
    const u = resetTarget(c, c.params[0]);
    const pw = await hash(checkPolicy(c.body.password));
    tx(c.db, () => {
      c.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(pw, u.id);
      c.db.prepare('DELETE FROM reset_tokens WHERE user_id = ?').run(u.id);
      endSessions(c.db, u.id);
    });
    c.audit('auth.reset.ok', { actor: u.id });
    c.throttle.ok(`u:${u.id}`); // a new password lifts the pause that wrong tries with the old one left
    if (u.role !== 'admin' && !passwordLoginOn(c)) return { signedIn: false };
    startSession(c, u.id);
    return { signedIn: true, id: u.id, name: u.name, role: u.role };
  }, true],
  ['GET', /^\/api\/auth\/config$/, (c) => ({ password: passwordLoginOn(c), oidc: c.oidc ? { label: c.oidc.cfg.label } : null,
    firstSignup: noCooks(c.db), passkeys: !!rpOf(c.env) }), true],
  ['GET', /^\/api\/settings\/server$/, (c) => {
    requireAdmin(c);
    return { passwordLogin: passwordLoginOn(c), oidc: { configured: !!c.oidc, label: c.oidc?.cfg.label ?? null } };
  }],
  ['PATCH', /^\/api\/settings\/server$/, (c) => {
    requireAdmin(c);
    if (typeof c.body.passwordLogin !== 'boolean') throw new HttpError(400, 'passwordLogin must be true or false');
    c.audit('admin.settings', { detail: { passwordLogin: c.body.passwordLogin } });
    c.db.prepare("INSERT INTO settings (key, value) VALUES ('password_login', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(c.body.passwordLogin ? 'on' : 'off');
    return { passwordLogin: c.body.passwordLogin };
  }],
  // Admins can ask for removed Cooks too (?removed=1) so they can restore them
  ['GET', /^\/api\/users$/, (c) => c.db.prepare(
    `SELECT id, name, role, EXISTS (SELECT 1 FROM oidc_identities WHERE user_id = users.id) AS oidc${c.user!.role === 'admin' && c.url.searchParams.get('removed') ? ', removed' : ''} FROM users WHERE ${c.user!.role === 'admin' && c.url.searchParams.get('removed') ? '1' : 'removed = 0'} ORDER BY id`).all()],
  ['PATCH', /^\/api\/users\/(\d+)$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]), role = c.body.role;
    if (role !== 'admin' && role !== 'cook') throw new HttpError(400, 'role must be admin or cook');
    const u = c.db.prepare('SELECT role, removed FROM users WHERE id = ?').get(id) as any;
    if (!u || u.removed) throw new HttpError(404, 'cook not found');
    if (c.db.prepare('SELECT 1 FROM oidc_identities WHERE user_id = ?').get(id)) throw new HttpError(409, 'this role is set by the sign-in provider');
    if (u.role === 'admin' && role === 'cook' && activeAdmins(c.db) <= 1) throw new HttpError(409, 'there must be at least one Admin');
    c.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    c.audit('admin.role', { target: id, detail: { role } });
  }],
  ['DELETE', /^\/api\/users\/(\d+)$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]);
    if (id === c.user!.id) throw new HttpError(400, 'cannot remove yourself');
    const u = c.db.prepare('SELECT role, removed FROM users WHERE id = ?').get(id) as any;
    if (!u) throw new HttpError(404, 'cook not found');
    if (!u.removed && u.role === 'admin' && activeAdmins(c.db) <= 1) throw new HttpError(409, 'there must be at least one Admin');
    c.db.prepare('UPDATE users SET removed = 1 WHERE id = ?').run(id);
    endSessions(c.db, id); // also voids a device code, so a restore can't revive it
    c.db.prepare('DELETE FROM reset_tokens WHERE user_id = ?').run(id); // a restore must not revive an old link
    c.audit('admin.remove', { target: id });
  }],
  ['POST', /^\/api\/users\/(\d+)\/restore$/, (c) => {
    requireAdmin(c);
    if (!c.db.prepare('UPDATE users SET removed = 0 WHERE id = ?').run(Number(c.params[0])).changes) throw new HttpError(404, 'cook not found');
    c.audit('admin.restore', { target: Number(c.params[0]) });
  }],
  ['GET', /^\/api\/categories$/, (c) => c.db.prepare('SELECT id, name FROM categories ORDER BY id').all()],
  ['POST', /^\/api\/categories$/, (c) => {
    requireAdmin(c);
    const id = Number(upsertCategory(c, null));
    c.audit('admin.category.create', { detail: { id } });
    return { id, __status: 201 };
  }],
  ['PATCH', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    upsertCategory(c, Number(c.params[0]));
    c.audit('admin.category.rename', { detail: { id: Number(c.params[0]) } });
  }],
  ['DELETE', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    c.db.prepare('UPDATE recipes SET category_id = NULL WHERE category_id = ?').run(Number(c.params[0]));
    c.db.prepare('DELETE FROM categories WHERE id = ?').run(Number(c.params[0]));
    c.audit('admin.category.delete', { detail: { id: Number(c.params[0]) } });
  }],
];

function upsertCategory(c: Ctx, id: number | null) {
  const name = text(c.body.name, LIMIT.category, 'name');
  if (c.db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) throw new HttpError(409, 'category exists');
  if (id === null) return c.db.prepare('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid;
  if (!c.db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id).changes) throw new HttpError(404, 'category not found');
}
