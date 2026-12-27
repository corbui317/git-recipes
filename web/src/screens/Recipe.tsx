import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, coverUrl } from '../lib/api';
import { useAct, useLoad } from '../hooks';
import { Msg, Waiting } from '../Shell';
import { Page } from './recipe/Page';
import { HistoryTab } from './recipe/HistoryTab';
import { CompareTab } from './recipe/CompareTab';
import { BranchesTab } from './recipe/BranchesTab';
import { Share } from './recipe/Share';
import { LogTab } from './recipe/LogTab';
import { LabelsTab } from './recipe/LabelsTab';
import type { RecipeFull } from '../lib/types';

// The Recipe page: the recipe first, tabs for the git part.
export function Recipe() {
  const id = useParams().id!;
  // Keyed, so another recipe starts fresh: servings, selected Version and messages.
  return <RecipePage key={id} id={id} />;
}

function RecipePage({ id }: { id: string }) {
  const nav = useNavigate(), [q] = useSearchParams();
  const branch = q.get('branch') ?? '', servings = q.get('servings') ?? '';
  const keep = new URLSearchParams([...(branch ? [['branch', branch]] : []), ...(servings ? [['servings', servings]] : [])]);
  const { data: r, error, reload } = useLoad(() => api<RecipeFull>('GET', `/recipes/${id}?${keep}`), [id, String(keep)]);
  const { msg, run } = useAct(reload);
  const [sv, setSv] = useState<string>();
  const [sharing, setSharing] = useState(false);
  useEffect(() => setSv(undefined), [branch]); // another Branch has its own Servings
  if (!r) return <Waiting error={error} />;
  const c = r.content, f = r.fork, merged = r.branches.find((b) => b.id === r.branch)?.merged;
  const tabs: [string, string][] = [['history', 'History'], ['compare', 'Compare'], ['branches', 'Branches'], ['log', 'Cook log'], ...(r.canEdit ? [['settings', 'Settings'] as [string, string]] : [])];
  const tab = tabs.some(([k]) => k === q.get('tab')) ? q.get('tab')! : 'history';
  const link = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(keep);
    Object.entries(extra).forEach(([k, v]) => p.set(k, v));
    return `/recipe/${id}?${p}`;
  };
  const svVal = sv ?? String(c.servings);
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
            <button aria-label="Favourite" onClick={() => run(async () => { await api(r.favourite ? 'DELETE' : 'PUT', `/recipes/${id}/favourite`); })}>{r.favourite ? '★ Favourite' : '☆ Favourite'}</button>
            <button onClick={() => run(async () => { await api('POST', '/shopping/recipes', { recipeId: Number(id), servings: Number(svVal), branchId: r.branch }); alert('Added to your shopping list'); })}>Add to shopping list</button>
            <button onClick={() => window.print()}>Print</button>
            {r.canEdit && !merged && <button onClick={() => nav(`/edit/${id}` + (branch ? `?branch=${branch}` : ''))}>Edit</button>}
            <button onClick={() => run(async () => nav(`/recipe/${(await api('POST', `/recipes/${id}/fork`)).id}`))}>Fork</button>
            <button onClick={() => setSharing(true)}>Share</button>
          </div>
        </div>
      </div>
      {sharing && <Share r={r} reload={reload} onClose={() => setSharing(false)} />}
      <Msg text={msg || error} />
      <Page c={c} />
      <div className="tabs noprint">{tabs.map(([k, t]) => <Link key={k} className={k === tab ? 'on' : ''} to={link({ tab: k })}>{t}</Link>)}</div>
      <div className="panel" id="panel">
        {tab === 'history' && <HistoryTab r={r} id={id} reload={reload} />}
        {tab === 'compare' && <CompareTab r={r} id={id} />}
        {tab === 'branches' && <BranchesTab key={r.branch ?? 'main'} r={r} id={id} merged={!!merged} reload={reload} />}
        {tab === 'log' && <LogTab id={id} />}
        {tab === 'settings' && <LabelsTab r={r} id={id} reload={reload} />}
      </div>
    </>
  );
}
