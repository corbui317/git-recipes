import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { loadFailed, useAct, useLoad } from '../../hooks';
import { Waiting } from '../../Shell';
import { Page } from './common';

type Ev = { id: number; at: string; kind: string; label: string; ip?: string; detail?: unknown; actor?: string; target?: string };
type Res = { enabled: boolean; events: Ev[]; next: number | null; total: number };
type Cook = { id: number; name: string };
const TYPES = [['', 'All'], ['signin', 'Sign-ins'], ['account', 'Account changes'], ['admin', 'Admin actions'], ['token', 'Token use']];
// Local YYYY-MM-DD for the date inputs, and the ISO time of that local midnight (plus `add` days) for the api.
const local = (d: Date) => d.toLocaleDateString('en-CA');
const midnight = (day: string, add = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + add).toISOString(); };
const QUICK: [string, number | null][] = [['Today', 0], ['7 days', 7], ['30 days', 30], ['All', null]];
const bad = (k: string) => /\.(fail|locked|refused)$/.test(k);
const dayOf = (at: string) => {
  const d = new Date(at), today = new Date(), y = new Date(Date.now() - 86_400_000);
  return d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};

export function Log() {
  const { data: cooks, error: cooksError } = useLoad(() => api<Cook[]>('GET', '/users?removed=1'), []);
  const [q, setQ] = useState(''), [dq, setDq] = useState(''), [type, setType] = useState(''), [cook, setCook] = useState('');
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [quick, setQuick] = useState('All');
  const [res, setRes] = useState<Res>(), [events, setEvents] = useState<Ev[]>([]), [open, setOpen] = useState<number | null>(null);
  const loading = useRef(false), gen = useRef(0);
  const { msg, run } = useAct(() => setN((x) => x + 1));
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);

  const url = useCallback((before?: number) => '/audit?' + new URLSearchParams({ limit: '50', ...(before ? { before: String(before) } : {}), ...(type ? { type } : {}), ...(cook ? { cook } : {}), ...(from ? { from: midnight(from) } : {}), ...(to ? { to: midnight(to, 1) } : {}), ...(dq ? { q: dq } : {}) }), [type, cook, from, to, dq]);
  // Any filter change restarts from the newest entry.
  useEffect(() => {
    const g = ++gen.current; loading.current = false;
    api<Res>('GET', url()).then((r) => { if (g === gen.current) { setRes(r); setEvents(r.events); setOpen(null); setError(''); } }, (e) => { if (g === gen.current) setError(loadFailed(e)); });
  }, [url, n]);
  const more = () => {
    if (loading.current || !res?.next) return;
    loading.current = true; const g = gen.current, before = res.next;
    api<Res>('GET', url(before)).then((r) => { if (g === gen.current) { setError(''); setRes({ ...res, next: r.next }); setEvents((old) => [...old, ...r.events.filter((e) => !old.some((o) => o.id === e.id))]); } loading.current = false; }, (e) => { loading.current = false; if (g === gen.current) setError(loadFailed(e)); });
  };
  const pick = (name: string, days: number | null) => { setQuick(name); setTo(''); setFrom(days === null ? '' : local(new Date(Date.now() - days * 86_400_000))); };

  if (res && !res.enabled) return <Page title="Activity log" msg={msg}><p className="muted">The activity log is turned off (AUDIT_LOG=0).</p></Page>;
  let last = '';
  return <Page title="Activity log" msg={msg || error || cooksError}>
    <div className="tools">
      <input type="search" aria-label="Search the log" placeholder="Search names, IPs, details" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
      <div className="row seg" role="group" aria-label="Type">{TYPES.map(([v, l]) => <button key={v} aria-pressed={type === v} className={type === v ? 'on' : ''} onClick={() => setType(v)}>{l}</button>)}</div>
      <div className="row">
        <select aria-label="Cook" value={cook} onChange={(e) => setCook(e.target.value)}><option value="">Every Cook</option>{cooks?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <div className="row seg" role="group" aria-label="Dates">{QUICK.map(([l, d]) => <button key={l} aria-pressed={quick === l} className={quick === l ? 'on' : ''} onClick={() => pick(l, d)}>{l}</button>)}
          <button aria-pressed={quick === 'Custom'} className={quick === 'Custom' ? 'on' : ''} onClick={() => setQuick('Custom')}>Custom</button></div>
        {quick === 'Custom' && <><input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} /></>}
      </div>
    </div>
    {!res && !error && <Waiting />}
    {res && <p className="muted" role="status">{res.total} {res.total === 1 ? 'entry' : 'entries'}</p>}
    <div className="logbox" tabIndex={-1} onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) more(); }}>
      {events.map((e) => { const d = dayOf(e.at), head = d !== last; last = d; const shown = open === e.id; return <div key={e.id}>
        {head && <h4>{d}</h4>}
        <div className={'ev' + (bad(e.kind) ? ' bad' : '')} role="button" tabIndex={0} aria-expanded={shown} onClick={() => setOpen(shown ? null : e.id)} onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); setOpen(shown ? null : e.id); } }}>
          <span className="muted">{new Date(e.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
          <span>{e.label}{e.actor || e.target ? <span className="muted"> · {e.actor || '—'}{e.target ? ' → ' + e.target : ''}</span> : null}</span>
          {shown && <span className="more">{e.ip || 'no IP'} · {e.kind}{e.detail ? ' · ' + JSON.stringify(e.detail) : ''}</span>}
        </div></div>; })}
      {res && !events.length && <p className="end">Nothing matches.</p>}
      {res && events.length > 0 && res.next === null && <p className="end">That's everything.</p>}
    </div>
    <p><button onClick={() => confirm('Clear the activity log? The clearing itself is recorded.') && run(() => api('DELETE', '/audit'))}>Clear the log</button></p>
  </Page>;
}
