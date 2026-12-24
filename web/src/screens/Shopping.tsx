import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { round2 } from '../lib/format';
import { useAct, useLoad } from '../hooks';
import { Msg, Waiting } from '../Shell';

type Line = { id: number; ticked: boolean; extra?: boolean; item: string; qty?: number | null; unit?: string | null; text?: string };
type List = { lines: Line[]; recipes: { id: number; recipeId: number; title: string; servings: number }[] };

export function Shopping() {
  const { data: s, error, reload } = useLoad(() => api<List>('GET', '/shopping'), []);
  const { msg, run, form } = useAct(reload);
  if (!s) return <Waiting error={error} />;
  return (
    <>
      <h1>Shopping list</h1><Msg text={msg || error} />
      <form id="add" className="row" onSubmit={form((v, f) => run(() => api('POST', '/shopping/items', v)).then((ok) => ok && f.reset()))}>
        <input name="text" placeholder="Add an item" required style={{ flex: '1 1 12rem' }} /><button>Add</button>
      </form>
      <div className="list"><ul>
        {s.lines.map((l) => (
          <li key={l.id}><label className={l.ticked ? 'done' : ''}>
            <input type="checkbox" checked={l.ticked} onChange={(e) => run(() => api('PATCH', `/shopping/lines/${l.id}`, { ticked: e.target.checked }))} />
            {' '}{l.extra ? l.item : `${l.qty != null ? round2(l.qty) + (l.unit ? ' ' + l.unit : '') : l.text} ${l.item}`}</label></li>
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
