import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { amount, today } from '../lib/format';
import { useLoad } from '../hooks';
import { Msg } from '../Shell';
import type { RecipeFull } from '../lib/types';

// Cook mode: a step at a time, ticks kept only while you are in it.
export function Cook() {
  const id = useParams().id!, [q] = useSearchParams(), nav = useNavigate();
  const branch = q.get('branch');
  const bq = branch ? `branch=${branch}` : '';
  const { data: first } = useLoad(() => api<RecipeFull>('GET', `/recipes/${id}?${bq}`), [id, bq]);
  const [sv, setSv] = useState(q.get('servings') ?? '');
  const [r, setR] = useState<RecipeFull>();
  const [n, setN] = useState(0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');
  const wake = useRef<WakeLockSentinel | null>(null);

  const keepAwake = async () => { try { wake.current = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* no wake lock here */ } };
  const release = () => { wake.current?.release?.().catch(() => {}); wake.current = null; };
  useEffect(() => {
    if (!r) return;
    keepAwake();
    const vis = () => { if (document.visibilityState === 'visible') keepAwake(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); release(); };
  }, [r]);

  if (!first) return null;
  const leave = () => { release(); nav(`/recipe/${id}?` + new URLSearchParams([...(branch ? [['branch', branch]] : []), ['servings', sv || String(first.content.servings)]])); };

  if (!r) {
    return (
      <>
        <h1>{first.content.title}</h1>
        <form id="sf" className="row cook" onSubmit={async (e) => {
          e.preventDefault();
          try { setR(await api('GET', `/recipes/${id}?${new URLSearchParams([...(branch ? [['branch', branch]] : []), ['servings', String(Number(sv))]])}`)); } catch (err: any) { setMsg(err.message); }
        }}>
          <label>How many servings? <input name="sv" id="sv" type="number" min="1" step="any" value={sv || first.content.servings} onChange={(e) => setSv(e.target.value)} /></label>
          <button className="primary">Start cooking</button>
        </form>
        <Msg text={msg} />
      </>
    );
  }
  const c = r.content, last = n >= c.steps.length;
  return (
    <div className="cook">
      <div className="row"><b>{c.title}</b><span className="muted">for {c.servings}</span><button className="link" onClick={leave} style={{ marginLeft: 'auto' }}>Leave</button></div>
      <details open={n === 0}><summary>Ingredients</summary>
        {c.ingredients.map((i) => (
          <label key={i.id}><input type="checkbox" checked={ticked.has(i.id)} onChange={(e) => setTicked((t) => { const x = new Set(t); if (e.target.checked) x.add(i.id); else x.delete(i.id); return x; })} /> {amount(i)} {i.item}</label>
        ))}
      </details>
      {last ? (
        <>
          <h2>All done!</h2>
          <form id="lf" className="stack" onSubmit={async (e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
            try { if (f.note.trim()) await api('POST', `/recipes/${id}/cooklog`, { ...f, versionId: r.version.id }); leave(); } catch (err: any) { setMsg(err.message); }
          }}>
            <input type="date" name="date" defaultValue={today()} /><input name="note" placeholder="Add to the Cook log: how did it go?" /><button className="primary">Add to Cook log</button>
          </form>
        </>
      ) : (
        <><p className="muted">Step {n + 1} of {c.steps.length}</p><div className="stepText">{c.steps[n].text}</div></>
      )}
      <div className="row">
        <button disabled={n === 0} onClick={() => setN(n - 1)}>← Back</button>
        <button className="primary" onClick={() => (last ? leave() : setN(n + 1))}>{last ? 'Finish' : n === c.steps.length - 1 ? 'Done' : 'Next →'}</button>
      </div>
      <Msg text={msg} />
    </div>
  );
}
