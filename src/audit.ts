// The activity log: who did what, never what they typed. Emails are masked and tokens never appear.
import type { DatabaseSync } from 'node:sqlite';
import { requireAdmin } from './auth.ts';
import type { Route } from './app.ts';

export const maskEmail = (e: string) => e.replace(/^(.).*@(.).*$/, '$1…@$2…');

export type AuditOpts = { actor?: number | null; target?: number | null; ip?: string; detail?: Record<string, unknown> };
export function record(db: DatabaseSync, env: Record<string, string | undefined>, kind: string, o: AuditOpts = {}) {
  if (env.AUDIT_LOG === '0') return;
  const days = Number(env.AUDIT_DAYS) > 0 ? Number(env.AUDIT_DAYS) : 90;
  db.prepare('DELETE FROM audit WHERE at < ?').run(new Date(Date.now() - days * 86_400_000).toISOString());
  db.prepare('INSERT INTO audit (at, actor_id, kind, target_id, ip, detail) VALUES (?,?,?,?,?,?)')
    .run(new Date().toISOString(), o.actor ?? null, kind, o.target ?? null, o.ip ?? null, o.detail ? JSON.stringify(o.detail) : null);
}

export const auditRoutes: Route[] = [
  ['GET', /^\/api\/audit$/, (c) => {
    requireAdmin(c);
    const limit = Math.min(Math.max(Number(c.url.searchParams.get('limit')) || 200, 1), 1000);
    return {
      enabled: c.env.AUDIT_LOG !== '0',
      events: (c.db.prepare(`SELECT a.id, a.at, a.kind, a.ip, a.detail, a.actor_id actorId, u.name actor, a.target_id targetId, t.name target
        FROM audit a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_id ORDER BY a.id DESC LIMIT ?`).all(limit) as any[])
        .map((e) => ({ ...e, detail: e.detail ? JSON.parse(e.detail) : null })),
    };
  }],
  // Ids keep counting after a clear (AUTOINCREMENT), and the clear is itself the first new entry, so a gap always shows.
  ['DELETE', /^\/api\/audit$/, (c) => {
    requireAdmin(c);
    const { changes } = c.db.prepare('DELETE FROM audit').run();
    c.audit('admin.audit.clear', { detail: { removed: Number(changes) } });
  }],
];
