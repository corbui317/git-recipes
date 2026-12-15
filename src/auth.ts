import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError, type Ctx, type Route } from './app.ts';

const hash = (pw: string) => {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(pw, salt, 32).toString('hex');
};
const check = (pw: string, stored: string) => {
  const [salt, h] = stored.split(':');
  return timingSafeEqual(scryptSync(pw, salt, 32), Buffer.from(h, 'hex'));
};

function startSession({ db, setCookie }: Ctx, userId: number) {
  const token = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);
  setCookie(`sid=${token}; Path=/; HttpOnly; SameSite=Lax`);
}

const me = (c: Ctx) => {
  const u = c.db.prepare('SELECT id, name, role, theme, email, password IS NOT NULL AS hasPassword FROM users WHERE id = ?').get(c.user!.id) as any;
  return { ...u, hasPassword: !!u.hasPassword };
};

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
    if (!u || !c.body.password || !check(c.body.password, u.password)) throw new HttpError(401, 'wrong name or password');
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
  ['GET', /^\/api\/users$/, (c) =>
    c.db.prepare("SELECT id, name, role FROM users WHERE removed = 0 ORDER BY id").all()],
  ['DELETE', /^\/api\/users\/(\d+)$/, (c) => {
    requireAdmin(c);
    const id = Number(c.params[0]);
    if (id === c.user!.id) throw new HttpError(400, 'cannot remove yourself');
    c.db.prepare('UPDATE users SET removed = 1 WHERE id = ?').run(id);
    c.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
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
