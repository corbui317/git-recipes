import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, coverUrl } from '../lib/api';
import { useLoad } from '../hooks';
import type { Category, RecipeSummary } from '../lib/types';

export function List() {
  const nav = useNavigate();
  const { data } = useLoad(() => Promise.all([api<RecipeSummary[]>('GET', '/recipes'), api<Category[]>('GET', '/categories')]), []);
  const [list, setList] = useState<RecipeSummary[]>();
  const [f, setF] = useState({ q: '', category: '', tag: '', favourites: '' });
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (data) setList(data[0]); }, [data]);
  useEffect(() => {
    if (!touched) return;
    const t = setTimeout(async () => setList(await api('GET', '/recipes?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)))), 200);
    return () => clearTimeout(t);
  }, [f, touched]);
  if (!data) return null;
  const [all, cats] = data;
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort();
  const change = (next: typeof f) => { setTouched(true); setF(next); };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => change({ ...f, [k]: e.target.value });
  const fav = async (e: React.MouseEvent, r: RecipeSummary) => {
    e.preventDefault(); e.stopPropagation();
    await api(r.favourite ? 'DELETE' : 'PUT', `/recipes/${r.id}/favourite`);
    setList((l) => l?.map((x) => (x.id === r.id ? { ...x, favourite: !x.favourite } : x)));
  };
  return (
    <>
      <h1>Recipes</h1>
      <form id="s" className="row" onSubmit={(e) => e.preventDefault()}>
        <input name="q" type="search" placeholder="Search titles, ingredients, tags, and meals" style={{ flex: '1 1 14rem' }} value={f.q} onChange={set('q')} />
        <select name="category" value={f.category} onChange={set('category')}><option value="">Any category</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select name="tag" value={f.tag} onChange={set('tag')}><option value="">Any tag</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>
        <label><input type="checkbox" name="favourites" checked={!!f.favourites} onChange={(e) => change({ ...f, favourites: e.target.checked ? '1' : '' })} /> ★ Favourites</label>
      </form>
      <div className="row"><button className="primary" onClick={() => nav('/new')}>New recipe</button><button onClick={() => nav('/import')}>Import from a link</button></div>
      <div className="grid" id="grid">
        {list?.map((r) => (
          <Link key={r.id} className="card" to={`/recipe/${r.id}`}>
            {r.coverAt ? <img className="pic" loading="lazy" alt="" src={coverUrl(r.id, r.coverAt)} /> : <div className="tile">{r.title}</div>}
            <button className="star" onClick={(e) => fav(e, r)} aria-label="Favourite">{r.favourite ? '★' : '☆'}</button>
            <div className="body"><h3>{r.title}</h3>
              <div className="muted">{[r.categoryName, r.totalMinutes != null ? r.totalMinutes + ' min' : '', 'by ' + r.ownerName].filter(Boolean).join(' · ')}</div>
              <div>{r.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div></div>
          </Link>
        ))}
        {list?.length === 0 && <p className="muted">No recipes here yet.</p>}
      </div>
    </>
  );
}
