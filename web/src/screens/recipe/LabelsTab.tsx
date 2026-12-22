import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, coverUrl } from '../../lib/api';
import { shrink } from '../../lib/photo';
import { useAct, useLoad } from '../../hooks';
import { Msg, Waiting } from '../../Shell';
import type { Category, RecipeFull } from '../../lib/types';

// The Recipe's own Settings tab: cover photo, labels, contributors, delete.
export function LabelsTab({ r, id, reload }: { r: RecipeFull; id: string; reload: () => void }) {
  const nav = useNavigate();
  const { data, error } = useLoad(() => Promise.all([api<Category[]>('GET', '/categories'), r.canManage ? api<{ id: number; name: string }[]>('GET', '/users') : Promise.resolve([])]), [id]);
  const { msg, run } = useAct(reload);
  const [labels, setLabels] = useState({ cat: String(r.category?.id ?? ''), tags: r.tags.join(', ') });
  if (!data) return <Waiting error={error} />;
  const [cats, cooks] = data;
  const addable = cooks.filter((u) => u.id !== r.ownerId && !r.contributors.some((k) => k.id === u.id));
  return (
    <>
      <h2>Cover photo</h2>
      <div className="row">
        {r.coverAt ? <img alt="" src={coverUrl(id, r.coverAt)} style={{ height: '6rem', borderRadius: 8 }} /> : <span className="muted">None yet</span>}
        <label className="row"><span>{r.coverAt ? 'Replace' : 'Add'} photo</span>
          <input type="file" id="photo" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) run(async () => api('PUT', `/recipes/${id}/cover`, await shrink(file), 'image/jpeg')); }} /></label>
        {r.coverAt && <button onClick={() => run(() => api('DELETE', `/recipes/${id}/cover`))}>Remove photo</button>}
      </div>
      <h2>Category and tags</h2>
      <form id="lab" className="row" onSubmit={(e) => { e.preventDefault(); run(() => api('PUT', `/recipes/${id}/labels`, { categoryId: labels.cat ? Number(labels.cat) : null, tags: labels.tags.split(',').map((t) => t.trim()).filter(Boolean) })); }}>
        <select name="cat" value={labels.cat} onChange={(e) => setLabels({ ...labels, cat: e.target.value })}><option value="">No category</option>{cats.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>
        <input name="tags" placeholder="Tags, comma separated" value={labels.tags} onChange={(e) => setLabels({ ...labels, tags: e.target.value })} /><button>Save labels</button>
      </form>
      {r.canManage && <>
        <h2>Contributors</h2>
        <ul>{r.contributors.map((u) => <li key={u.id}>{u.name} <button className="link" onClick={() => run(() => api('DELETE', `/recipes/${id}/contributors/${u.id}`))}>remove</button></li>)}{!r.contributors.length && <li>None</li>}</ul>
        {addable.length > 0 && <form id="addc" className="row" onSubmit={(e) => { e.preventDefault(); const u = new FormData(e.currentTarget).get('u'); run(() => api('PUT', `/recipes/${id}/contributors/${u}`)); }}>
          <select name="u">{addable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select><button>Add contributor</button></form>}
        <h2>Delete</h2>
        <button onClick={() => run(async () => { if (confirm('Delete this recipe and all its history?')) { await api('DELETE', `/recipes/${id}`); nav('/'); } })}>Delete recipe</button>
      </>}
      {(msg || error) && <Msg text={msg || error} />}
    </>
  );
}
