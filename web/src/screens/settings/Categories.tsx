import { api } from '../../lib/api';
import { useLoad } from '../../hooks';
import type { Category } from '../../lib/types';
import { Page, useAct } from './common';

export function Categories() {
  const { data: cats, reload } = useLoad(() => api<Category[]>('GET', '/categories'), []);
  const { msg, run, form } = useAct(reload);
  if (!cats) return null;
  return <Page title="Categories" msg={msg}>
    <div className="panel">
      {cats.map((k) => <div className="item" key={k.id}><span className="name grow">{k.name}</span>
        <button className="link" onClick={() => { const name = prompt('New name'); if (name) run(() => api('PATCH', `/categories/${k.id}`, { name })); }}>rename</button>
        <button className="link" onClick={() => confirm('Delete this category? Recipes in it keep no category.') && run(() => api('DELETE', `/categories/${k.id}`))}>delete</button></div>)}
      <form className="row" onSubmit={form((v, f) => run(() => api('POST', '/categories', v)).then(() => f.reset()))}><input name="name" aria-label="New category" placeholder="New category" required /><button>Add category</button></form>
    </div>
  </Page>;
}
