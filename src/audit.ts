// The activity log: who did what, never what they typed. Emails are masked and tokens never appear.
import type { DatabaseSync } from 'node:sqlite';
import { requireAdmin } from './auth.ts';
import { HttpError } from './http.ts';
import type { Route } from './app.ts';
import { AUDIT_TYPES, KINDS, labelOf, type AuditType } from './auditKinds.ts';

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
    const p = c.url.searchParams, num = (k: string) => {
      const v = p.get(k); if (v === null || v === '') return null;
      if (!/^\d+$/.test(v)) throw new HttpError(400, `${k} must be a whole number`);
      return Number(v);
    };
    const limit = Math.min(Math.max(num('limit') ?? 50, 1), 200), before = num('before'), cook = num('cook');
    const type = p.get('type'), q = (p.get('q') ?? '').trim(), from = p.get('from'), to = p.get('to');
    if (q.length > 100) throw new HttpError(400, 'Search is at most 100 characters');
    if (type && !AUDIT_TYPES.includes(type as AuditType)) throw new HttpError(400, 'Unknown type');
    // A day (YYYY-MM-DD, whole UTC day) or an ISO time, so the page can send the viewer's local midnight.
    const bound = (v: string, end: boolean) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(v), t = Date.parse(day ? v + 'T00:00:00.000Z' : v);
      if (!/^\d{4}-\d{2}-\d{2}(T|$)/.test(v) || Number.isNaN(t)) throw new HttpError(400, 'Dates are YYYY-MM-DD or an ISO time');
      return new Date(day && end ? t + 86_400_000 : t).toISOString();
    };
    const where: string[] = [], args: (string | number)[] = [];
    if (type) { const ks = Object.keys(KINDS).filter((k) => KINDS[k][1] === type); where.push(`a.kind IN (${ks.map(() => '?').join(',')})`); args.push(...ks); }
    if (cook !== null) { where.push('(a.actor_id = ? OR a.target_id = ?)'); args.push(cook, cook); }
    if (from) { where.push('a.at >= ?'); args.push(bound(from, false)); }
    if (to) { where.push('a.at < ?'); args.push(bound(to, true)); }
    if (q) {
      const like = '%' + q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
      const ks = Object.keys(KINDS).filter((k) => KINDS[k][0].toLowerCase().includes(q.toLowerCase()));
      where.push(`(${['u.name', 't.name', 'a.ip', 'a.kind', 'a.detail'].map((f) => `lower(${f}) LIKE ? ESCAPE '\\'`).join(' OR ')}${ks.length ? ` OR a.kind IN (${ks.map(() => '?').join(',')})` : ''})`);
      args.push(like, like, like, like, like, ...ks);
    }
    const joins = 'FROM audit a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_id';
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = Number((c.db.prepare(`SELECT COUNT(*) n ${joins}${w}`).get(...args) as any).n);
    const page = before === null ? w : (w ? w + ' AND' : ' WHERE') + ' a.id < ?';
    const rows = c.db.prepare(`SELECT a.id, a.at, a.kind, a.ip, a.detail, a.actor_id actorId, u.name actor, a.target_id targetId, t.name target ${joins}${page} ORDER BY a.id DESC LIMIT ?`)
      .all(...args, ...(before === null ? [] : [before]), limit + 1) as any[];
    const events = rows.slice(0, limit).map((e) => ({ ...e, label: labelOf(e.kind), type: KINDS[e.kind]?.[1] ?? null, detail: e.detail ? JSON.parse(e.detail) : null }));
    return { enabled: c.env.AUDIT_LOG !== '0', events, next: rows.length > limit ? events[events.length - 1].id : null, total };
  }],
  // Ids keep counting after a clear (AUTOINCREMENT), and the clear is itself the first new entry, so a gap always shows.
  ['DELETE', /^\/api\/audit$/, (c) => {
    requireAdmin(c);
    const { changes } = c.db.prepare('DELETE FROM audit').run();
    c.audit('admin.audit.clear', { detail: { removed: Number(changes) } });
  }],
];
