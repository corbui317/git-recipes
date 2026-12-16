import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useLoad } from '../hooks';
import { Msg } from '../Shell';

type Line = { id: number; ticked: boolean; extra?: boolean; item: string; qty?: number | null; unit?: string | null; text?: string };
type List = { lines: Line[]; recipes: { id: number; recipeId: number; title: string; servings: number }[] };

export function Shopping() {
  const { data: s, reload } = useLoad(() => api<List>('GET', '/shopping'), []);
  const [msg, setMsg] = useState('');
  if (!s) return null;
  const run = (fn: () => Promise<unknown>) => fn().then(() => { setMsg(''); reload(); }, (e) => setMsg(e.message));
  return (
    <>
      <h1>Shopping list</h1><Msg text={msg} />
      <form id="add" className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; run(() => api('POST', '/shopping/items', Object.fromEntries(new FormData(f)))).then(() => f.reset()); }}>
        <input name="text" placeholder="Add an item" required style={{ flex: '1 1 12rem' }} /><button>Add</button>
      </form>
      <div className="list"><ul>
        {s.lines.map((l) => (
          <li key={l.id}><label className={l.ticked ? 'done' : ''}>
            <input type="checkbox" checked={l.ticked} onChange={(e) => run(() => api('PATCH', `/shopping/lines/${l.id}`, { ticked: e.target.checked }))} />
            {' '}{l.extra ? l.item : `${l.qty != null ? l.qty + (l.unit ? ' ' + l.unit : '') : l.text} ${l.item}`}</label></li>
        ))}
        {!s.lines.length && <li className="muted">Nothing on your list.</li>}
      </ul></div>
      {s.lines.some((l) => l.ticked) && <button onClick={() => run(() => api('DELETE', '/shopping/ticked'))}>Clear ticked</button>}
      <h2>Recipes on your list</h2>
      <ul>
        {s.recipes.map((r) => <li key={r.id}><Link to={`/recipe/${r.recipeId}`}>{r.title}</Link> for {r.servings} <button className="link" onClick={() => run(() => api('DELETE', `/shopping/recipes/${r.id}`))}>remove</button></li>)}
        {!s.recipes.length && <li className="muted">None</li>}
      </ul>
    </>
  );
}
