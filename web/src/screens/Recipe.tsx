import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, coverUrl, exportUrl } from '../lib/api';
import { amount, mins } from '../lib/format';
import { useLoad } from '../hooks';
import { Msg } from '../Shell';
import { HistoryTab, CompareTab, BranchesTab, LogTab, LabelsTab } from './RecipeTabs';
import type { Content, RecipeFull } from '../lib/types';

export const Page = ({ c }: { c: Content }) => (
  <>
    <p className="muted">{mins(c)}</p>
    <div className="cols">
      <div><h2>Ingredients</h2><ul>{c.ingredients.map((i) => <li key={i.id}><span className="amt">{amount(i)}</span> {i.item}</li>)}</ul></div>
      <div><h2>Steps</h2><ol className="steps">{c.steps.map((s) => <li key={s.id}>{s.text}</li>)}</ol></div>
    </div>
    {c.notes && <p><b>Notes.</b> {c.notes}</p>}
  </>
);

// The Recipe page: the recipe first, tabs for the git part.
export function Recipe() {
  const id = useParams().id!, nav = useNavigate(), [q] = useSearchParams();
  const branch = q.get('branch') ?? '', servings = q.get('servings') ?? '';
  const keep = new URLSearchParams([...(branch ? [['branch', branch]] : []), ...(servings ? [['servings', servings]] : [])]);
  const { data: r, reload } = useLoad(() => api<RecipeFull>('GET', `/recipes/${id}?${keep}`), [id, String(keep)]);
  const [msg, setMsg] = useState('');
  const [sv, setSv] = useState<string>();
  if (!r) return null;
  const c = r.content, f = r.fork, merged = r.branches.find((b) => b.id === r.branch)?.merged;
  const tabs: [string, string][] = [['history', 'History'], ['compare', 'Compare'], ['branches', 'Branches'], ['log', 'Cook log'], ...(r.canEdit ? [['settings', 'Settings'] as [string, string]] : [])];
  const tab = tabs.some(([k]) => k === q.get('tab')) ? q.get('tab')! : 'history';
  const link = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(keep);
    Object.entries(extra).forEach(([k, v]) => p.set(k, v));
    return `/recipe/${id}?${p}`;
  };
  const svVal = sv ?? String(c.servings);
  const run = (fn: () => Promise<unknown>) => fn().then(() => setMsg(''), (e) => setMsg(e.message));
  return (
    <>
      <p className="noprint"><Link to="/">← All recipes</Link></p>
      <div className={`top ${r.coverAt ? 'has-cover' : ''}`}>
        {r.coverAt && <img className="hero" alt="" src={coverUrl(id, r.coverAt)} />}
        <div>
          <h1>{c.title}</h1>
          <p className="muted">by {r.ownerName}{r.category ? ' · ' + r.category.name : ''} {r.tags.map((t) => <span key={t} className="chip">{t}</span>)}
            {f && (f.originalDeleted ? <><br />original deleted</> : <><br />forked from <Link to={`/recipe/${f.originalId}`}>{f.originalTitle}</Link>, version {f.versionN}{f.newVersions ? ` · Original has ${f.newVersions} new version${f.newVersions > 1 ? 's' : ''}` : ''}</>)}
            {r.source && <><br />Source: <a href={r.source} rel="noreferrer noopener">{r.source}</a></>}</p>
          <div className="row noprint">
            <label>Servings <input id="sv" type="number" min="1" value={svVal} style={{ width: '5rem' }} onChange={(e) => setSv(e.target.value)} onBlur={() => sv && sv !== String(c.servings) && nav(link({ servings: sv }))} onKeyDown={(e) => e.key === 'Enter' && sv && nav(link({ servings: sv }))} /></label>
            <button className="primary" onClick={() => nav(`/cook/${id}?` + new URLSearchParams([...keep, ['servings', svVal]]))}>Cook mode</button>
            <button aria-label="Favourite" onClick={() => run(async () => { await api(r.favourite ? 'DELETE' : 'PUT', `/recipes/${id}/favourite`); reload(); })}>{r.favourite ? '★ Favourite' : '☆ Favourite'}</button>
            <button onClick={() => run(async () => { await api('POST', '/shopping/recipes', { recipeId: Number(id), servings: Number(svVal), branchId: r.branch }); alert('Added to your shopping list'); })}>Add to shopping list</button>
            <button onClick={() => window.print()}>Print</button>
            {r.canEdit && !merged && <button onClick={() => nav(`/edit/${id}` + (branch ? `?branch=${branch}` : ''))}>Edit</button>}
            <button onClick={() => run(async () => nav(`/recipe/${(await api('POST', `/recipes/${id}/fork`)).id}`))}>Fork</button>
            <a href={exportUrl(id)}>Export</a>
          </div>
        </div>
      </div>
      <Msg text={msg} />
      <Page c={c} />
      <div className="tabs noprint">{tabs.map(([k, t]) => <Link key={k} className={k === tab ? 'on' : ''} to={link({ tab: k })}>{t}</Link>)}</div>
      <div className="panel" id="panel">
        {tab === 'history' && <HistoryTab r={r} id={id} reload={reload} />}
        {tab === 'compare' && <CompareTab r={r} id={id} />}
        {tab === 'branches' && <BranchesTab r={r} id={id} merged={!!merged} reload={reload} />}
        {tab === 'log' && <LogTab id={id} />}
        {tab === 'settings' && <LabelsTab r={r} id={id} reload={reload} />}
      </div>
    </>
  );
}
