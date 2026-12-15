import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError, type Ctx, type Route } from './app.ts';

const hash = (pw: string) => {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(pw, salt, 32).toString('hex');
};
const check = (pw: string, stored: string) => {
  const [salt, h] = stored.split(':');
  return timingSafeEqual(scryptSync(pw, salt, 32), Buffer.from(h, 'hex'));
};

export function startSession({ db, setCookie }: Ctx, userId: number) {
  const token = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);
  setCookie(`sid=${token}; Path=/; HttpOnly; SameSite=Lax`);
}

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

const resetTarget = (db: Ctx['db'], token: string) => {
  const u = db.prepare('SELECT u.id, u.name, u.role FROM reset_tokens r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.expires_at > ? AND u.removed = 0').get(sha(token), Date.now()) as any;
  if (!u) throw new HttpError(404, 'this reset link is invalid or has expired');
  return u as { id: number; name: string; role: string };
};

const me = (c: Ctx) => {
  const u = c.db.prepare('SELECT id, name, role, theme, email, password IS NOT NULL AS hasPassword FROM users WHERE id = ?').get(c.user!.id) as any;
  const l = c.db.prepare('SELECT email, name, last_login lastLogin FROM oidc_identities WHERE user_id = ?').get(c.user!.id) as any;
  return { ...u, hasPassword: !!u.hasPassword, oidc: { configured: !!c.oidc, label: c.oidc?.cfg.label ?? null, linked: l ? { ...l } : null } };
};

// The Admin switch hides password sign-in for Cooks; Admins can always use their password.
const passwordLoginOn = (c: Ctx) => (c.db.prepare("SELECT value FROM settings WHERE key = 'password_login'").get() as any)?.value !== 'off';
export const activeAdmins = (db: Ctx['db']) => (db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND removed = 0").get() as any).n as number;

export const requireAdmin = (c: Ctx) => {
  if (c.user!.role !== 'admin') throw new HttpError(403, 'admin only');
};

export const authRoutes: Route[] = [
  ['POST', /^\/api\/signup$/, (c) => {
    const { name, password, invite } = c.body;
    if (!name || !password) throw new HttpError(400, 'name and password required');
    const first = (c.db.prepare('SELECT COUNT(*) n FROM users').get() as any).n === 0;
    if (!first) {
      const inv = invite && c.db.prepare('SELECT * FROM invites WHERE token = ? AND used_by IS NULL').get(invite);
      if (!inv) throw new HttpError(403, 'signup is closed: an invite is required');
    }
    if (c.db.prepare('SELECT 1 FROM users WHERE name = ?').get(name)) throw new HttpError(409, 'name taken');
    const role = first ? 'admin' : 'cook';
    const id = Number(c.db.prepare('INSERT INTO users (name, password, role) VALUES (?, ?, ?)').run(name, hash(password), role).lastInsertRowid);
    if (!first) c.db.prepare('UPDATE invites SET used_by = ? WHERE token = ?').run(id, invite);
    startSession(c, id);
    return { id, name, role, __status: 201 };
  }, true],
  ['POST', /^\/api\/login$/, (c) => {
    const u = c.db.prepare('SELECT * FROM users WHERE name = ? AND removed = 0').get(c.body.name) as any;
    if (!u || !u.password || !c.body.password || !check(c.body.password, u.password)) throw new HttpError(401, 'wrong name or password');
    // checked after the password so a wrong guess never tells which names exist
    if (!passwordLoginOn(c) && u.role !== 'admin') throw new HttpError(403, 'password sign-in is turned off on this server');
    startSession(c, u.id);
    return { id: u.id, name: u.name, role: u.role };
  }, true],
  ['POST', /^\/api\/logout$/, (c) => {
    const token = /(?:^|; )sid=([^;]*)/.exec(c.req.headers.get('cookie') ?? '')?.[1];
    if (token) c.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    c.setCookie('sid=; Path=/; Max-Age=0');
  }, true],
  ['GET', /^\/api\/me$/, (c) => me(c)],
  ['PATCH', /^\/api\/me$/, (c) => {
    const { name, email, theme } = c.body, id = c.user!.id;
    if (theme !== undefined) {
      if (!['light', 'dark', 'system'].includes(theme)) throw new HttpError(400, 'theme must be light, dark or system');
      c.db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, id);
    }
    if (name !== undefined) {
      const n = typeof name === 'string' ? name.trim() : '';
      if (!n) throw new HttpError(400, 'name required');
      if (c.db.prepare('SELECT 1 FROM users WHERE name = ? AND id != ?').get(n, id)) throw new HttpError(409, 'name taken');
      c.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(n, id);
    }
    if (email !== undefined) {
      const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (e && !/^[^@\s]+@[^@\s]+$/.test(e)) throw new HttpError(400, 'that is not an email address');
      if (e && c.db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(e, id)) throw new HttpError(409, 'email taken');
      c.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(e || null, id);
    }
    return me(c);
  }],
  ['POST', /^\/api\/me\/password$/, (c) => {
    const { current, next } = c.body;
    const u = c.db.prepare('SELECT password FROM users WHERE id = ?').get(c.user!.id) as any;
    if (!u.password) throw new HttpError(400, 'this account signs in with the provider and has no password');
    if (typeof next !== 'string' || !next) throw new HttpError(400, 'new password required');
    if (typeof current !== 'string' || !check(current, u.password)) throw new HttpError(403, 'current password is wrong');
    c.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash(next), c.user!.id);
  }],
  ['POST', /^\/api\/invites$/, (c) => {
    requireAdmin(c);
    const token = randomBytes(12).toString('hex');
    c.db.prepare('INSERT INTO invites (token) VALUES (?)').run(token);
    return { token, link: `/#invite=${token}`, __status: 201 };
  }],
  ['POST', /^\/api\/users\/(\d+)\/reset$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]);
    if (id === c.user!.id) throw new HttpError(400, 'use Change password');
    const token = makeResetLink(c.db, id);
    return { token, link: `/#reset=${token}`, __status: 201 };
  }],
  ['GET', /^\/api\/reset\/([0-9a-f]+)$/, (c) => ({ name: resetTarget(c.db, c.params[0]).name }), true],
  ['POST', /^\/api\/reset\/([0-9a-f]+)$/, (c) => {
    const { password } = c.body;
    if (typeof password !== 'string' || !password) throw new HttpError(400, 'password required');
    const u = resetTarget(c.db, c.params[0]);
    c.db.exec('BEGIN');
    try {
      c.db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash(password), u.id);
      c.db.prepare('DELETE FROM reset_tokens WHERE user_id = ?').run(u.id);
      c.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      c.db.exec('COMMIT');
    } catch (e) { c.db.exec('ROLLBACK'); throw e; }
    if (u.role !== 'admin' && !passwordLoginOn(c)) return { signedIn: false };
    startSession(c, u.id);
    return { signedIn: true, id: u.id, name: u.name, role: u.role };
  }, true],
  ['GET', /^\/api\/auth\/config$/, (c) => ({ password: passwordLoginOn(c), oidc: c.oidc ? { label: c.oidc.cfg.label } : null,
    firstSignup: (c.db.prepare('SELECT COUNT(*) n FROM users').get() as any).n === 0 }), true],
  ['GET', /^\/api\/settings\/server$/, (c) => {
    requireAdmin(c);
    return { passwordLogin: passwordLoginOn(c), oidc: { configured: !!c.oidc, label: c.oidc?.cfg.label ?? null } };
  }],
  ['PATCH', /^\/api\/settings\/server$/, (c) => {
    requireAdmin(c);
    if (typeof c.body.passwordLogin !== 'boolean') throw new HttpError(400, 'passwordLogin must be true or false');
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
  }],
  ['DELETE', /^\/api\/users\/(\d+)$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]);
    if (id === c.user!.id) throw new HttpError(400, 'cannot remove yourself');
    const u = c.db.prepare('SELECT role, removed FROM users WHERE id = ?').get(id) as any;
    if (u && !u.removed && u.role === 'admin' && activeAdmins(c.db) <= 1) throw new HttpError(409, 'there must be at least one Admin');
    c.db.prepare('UPDATE users SET removed = 1 WHERE id = ?').run(id);
    c.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    c.db.prepare('DELETE FROM reset_tokens WHERE user_id = ?').run(id); // a restore must not revive an old link
  }],
  ['POST', /^\/api\/users\/(\d+)\/restore$/, (c) => {
    requireAdmin(c);
    if (!c.db.prepare('UPDATE users SET removed = 0 WHERE id = ?').run(Number(c.params[0])).changes) throw new HttpError(404, 'cook not found');
  }],
  ['GET', /^\/api\/categories$/, (c) => c.db.prepare('SELECT id, name FROM categories ORDER BY id').all()],
  ['POST', /^\/api\/categories$/, (c) => {
    requireAdmin(c);
    const id = Number(upsertCategory(c, null));
    return { id, __status: 201 };
  }],
  ['PATCH', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    upsertCategory(c, Number(c.params[0]));
  }],
  ['DELETE', /^\/api\/categories\/(\d+)$/, (c) => {
    requireAdmin(c);
    c.db.prepare('UPDATE recipes SET category_id = NULL WHERE category_id = ?').run(Number(c.params[0]));
    c.db.prepare('DELETE FROM categories WHERE id = ?').run(Number(c.params[0]));
  }],
];

function upsertCategory(c: Ctx, id: number | null) {
  const name = typeof c.body.name === 'string' ? c.body.name.trim() : '';
  if (!name) throw new HttpError(400, 'name required');
  if (c.db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) throw new HttpError(409, 'category exists');
  if (id === null) return c.db.prepare('INSERT INTO categories (name) VALUES (?)').run(name).lastInsertRowid;
  if (!c.db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id).changes) throw new HttpError(404, 'category not found');
}
