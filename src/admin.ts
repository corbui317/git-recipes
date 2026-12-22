// What only an Admin does: invites, reset links for others, server settings and managing Cooks (the Cook list is open to all).
import { randomBytes } from 'node:crypto';
import { HttpError } from './http.ts';
import type { Route } from './app.ts';
import { sha } from './password.ts';
import { requireAdmin, activeAdmins, passwordLoginOn, endSessions, makeResetLink } from './auth.ts';

const INVITE_MS = 7 * 86_400_000;

export const adminRoutes: Route[] = [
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
];
