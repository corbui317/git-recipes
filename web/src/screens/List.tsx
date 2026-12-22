import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, coverUrl } from '../lib/api';
import { useAct, useLoad } from '../hooks';
import { Msg, Waiting } from '../Shell';
import type { Category, RecipeSummary } from '../lib/types';

const noFilter = { q: '', category: '', tag: '', favourites: '' };

export function List() {
  const nav = useNavigate();
  const first = useLoad(() => Promise.all([api<RecipeSummary[]>('GET', '/recipes'), api<Category[]>('GET', '/categories')]), []);
  const [f, setF] = useState(noFilter);
  const [query, setQuery] = useState<string>(); // unset until a filter is touched
  const found = useLoad(async () => (query === undefined ? undefined : api<RecipeSummary[]>('GET', '/recipes?' + query)), [query]);
  const [favourited, setFavourited] = useState<Record<number, boolean>>({}); // Favourites changed since the lists were fetched
  const { msg, setMsg, run } = useAct();
  useEffect(() => {
    if (f === noFilter) return;
    const t = setTimeout(() => { setMsg(''); setQuery(String(new URLSearchParams(Object.entries(f).filter(([, v]) => v)))); }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f]);
  if (!first.data) return <Waiting error={first.error} />;
  const [all, cats] = first.data;
  const list = (found.data ?? all).map((r) => ({ ...r, favourite: favourited[r.id] ?? r.favourite }));
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const fav = (e: React.MouseEvent, r: RecipeSummary) => {
    e.preventDefault(); e.stopPropagation();
    run(async () => {
      await api(r.favourite ? 'DELETE' : 'PUT', `/recipes/${r.id}/favourite`);
      setFavourited((x) => ({ ...x, [r.id]: !r.favourite }));
    });
  };
  return (
    <>
      <h1>Recipes</h1><Msg text={msg || found.error} />
      <form id="s" className="row" onSubmit={(e) => { e.preventDefault(); found.reload(); }}>
        <input name="q" type="search" placeholder="Search titles, ingredients, tags, and meals" style={{ flex: '1 1 14rem' }} value={f.q} onChange={set('q')} />
        <select name="category" value={f.category} onChange={set('category')}><option value="">Any category</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select name="tag" value={f.tag} onChange={set('tag')}><option value="">Any tag</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>
        <label><input type="checkbox" name="favourites" checked={!!f.favourites} onChange={(e) => setF({ ...f, favourites: e.target.checked ? '1' : '' })} /> ★ Favourites</label>
      </form>
      <div className="row"><button className="primary" onClick={() => nav('/new')}>New recipe</button><button onClick={() => nav('/import')}>Import from a link</button></div>
      <div className="grid" id="grid">
        {list.map((r) => (
          <Link key={r.id} className="card" to={`/recipe/${r.id}`}>
            {r.coverAt ? <img className="pic" loading="lazy" alt="" src={coverUrl(r.id, r.coverAt)} /> : <div className="tile">{r.title}</div>}
            <button className="star" onClick={(e) => fav(e, r)} aria-label="Favourite">{r.favourite ? '★' : '☆'}</button>
            <div className="body"><h3>{r.title}</h3>
              <div className="muted">{[r.categoryName, r.totalMinutes != null ? r.totalMinutes + ' min' : '', 'by ' + r.ownerName].filter(Boolean).join(' · ')}</div>
              <div>{r.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div></div>
          </Link>
        ))}
        {list.length === 0 && <p className="muted">No recipes here yet.</p>}
      </div>
    </>
  );
}
