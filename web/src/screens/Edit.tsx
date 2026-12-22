import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fetchCover } from '../lib/api';
import { ingRow, moveRow, stepRow, toContent, type IngRow, type StepRow } from '../lib/recipeForm';
import { shrink } from '../lib/photo';
import { useAct, useLoad } from '../hooks';
import { Msg, Waiting } from '../Shell';
import type { Draft, RecipeFull } from '../lib/types';

// Ingredients and Steps are rows with ids that stay with the row.
function Rows<T extends { id: string }>({ rows, set, render, className }: { rows: T[]; set: (r: T[]) => void; render: (r: T, patch: (p: Partial<T>) => void) => React.ReactNode; className?: string }) {
  const dragged = useRef<number | null>(null);
  return <div>{rows.map((row, i) => (
    <div key={row.id} className={`ed ${className ?? ''}`} draggable
      onDragStart={() => { dragged.current = i; }}
      onDragOver={(e) => { if (dragged.current !== null) e.preventDefault(); }}
      onDrop={(e) => { if (dragged.current === null || dragged.current === i) return; e.preventDefault(); set(moveRow(rows, dragged.current, i)); dragged.current = null; }}>
      {render(row, (p) => set(rows.map((x, j) => (j === i ? { ...x, ...p } : x))))}
      <span>
        <button type="button" aria-label="Move up" onClick={() => set(moveRow(rows, i, i - 1))}>▲</button>
        <button type="button" aria-label="Move down" onClick={() => set(moveRow(rows, i, i + 1))}>▼</button>
        <button type="button" aria-label="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}>✕</button>
      </span>
    </div>
  ))}</div>;
}

export function Edit() {
  const id = useParams().id, [q] = useSearchParams(), branch = q.get('branch') ?? '';
  const draft = (useLocation().state as { draft?: Draft } | null)?.draft;
  const { data: r, error } = useLoad(async () => (id ? api<RecipeFull>('GET', `/recipes/${id}${branch ? `?branch=${branch}` : ''}`) : null), [id, branch]);
  if (r === undefined) return <Waiting error={error} />;
  return <Form r={r} draft={draft} />;
}

function Form({ r, draft }: { r: RecipeFull | null; draft?: Draft }) {
  const nav = useNavigate();
  const c = r?.content || draft?.content || { title: '', ingredients: [], steps: [], prepMinutes: null, cookMinutes: null, servings: 4, notes: '' };
  const [f, setF] = useState({ title: c.title, prep: String(c.prepMinutes ?? ''), cook: String(c.cookMinutes ?? ''), servings: String(c.servings), notes: c.notes ?? '', note: '' });
  const [ings, setIngs] = useState<IngRow[]>(() => (c.ingredients.length ? c.ingredients : [{} as any]).map(ingRow));
  const [steps, setSteps] = useState<StepRow[]>(() => (c.steps.length ? c.steps : [{} as any]).map(stepRow));
  const { msg, run, form } = useAct();
  const [saving, setSaving] = useState(false);
  // Set when someone else saved first: the next save goes on top of theirs, and only theirs.
  const [newestId, setNewestId] = useState<number>();
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const save = form(() => {
    setSaving(true);
    return run(async () => {
      const content = toContent(f, ings, steps);
      const nid = r ? r.id : (await api('POST', '/recipes', { ...content, ...(draft ? { source: draft.source, imageUrl: draft.imageUrl } : {}) })).id;
      if (r) await api('PUT', `/recipes/${nid}`, { content, note: f.note, branch: r.branch || undefined, baseVersionId: newestId ?? r.version.id })
        .catch((e) => { if (e.status === 409 && e.data.newestVersionId) setNewestId(e.data.newestVersionId); throw e; });
      // The server keeps the imported photo as fetched; shrink it here like any other Cover photo (ADR 0004).
      if (!r && draft?.imageUrl) {
        // shortcut: if this fails (tab closed, odd image) the photo stays as fetched, up to 5 MB; shrink on the server if that ever matters.
        try { const got = await fetchCover(nid); if (got) await api('PUT', `/recipes/${nid}/cover`, await shrink(got), 'image/jpeg'); } catch { /* keep the photo as fetched */ }
      }
      nav(`/recipe/${nid}${r?.branch ? '?branch=' + r.branch : ''}`);
    }).then((ok) => ok || setSaving(false));
  });
  return (
    <>
      <h1>{r ? 'Edit' : draft ? 'Check the imported' : 'New'} recipe</h1>
      <form id="f" className="stack" onSubmit={save}>
        <input name="title" placeholder="Title" value={f.title} onChange={on('title')} required />
        <div className="row">
          <input name="prep" type="number" placeholder="Prep minutes" value={f.prep} onChange={on('prep')} />
          <input name="cook" type="number" placeholder="Cook minutes" value={f.cook} onChange={on('cook')} />
          <label>Servings <input name="servings" type="number" min="1" value={f.servings} onChange={on('servings')} /></label>
        </div>
        <h2>Ingredients</h2>
        <Rows rows={ings} set={setIngs} render={(i, p) => <>
          <input className="amt" placeholder="200 or a pinch" aria-label="Amount" value={i.amt} onChange={(e) => p({ amt: e.target.value })} />
          <input className="unit" placeholder="unit" aria-label="Unit" value={i.unit} onChange={(e) => p({ unit: e.target.value })} />
          <input className="item" placeholder="item" aria-label="Item" value={i.item} onChange={(e) => p({ item: e.target.value })} />
        </>} />
        <button type="button" onClick={() => setIngs([...ings, ingRow()])}>+ Ingredient</button>
        <h2>Steps</h2>
        <Rows rows={steps} className="step" set={setSteps} render={(s, p) => <textarea rows={2} aria-label="Step" value={s.text} onChange={(e) => p({ text: e.target.value })} />} />
        <button type="button" onClick={() => setSteps([...steps, stepRow()])}>+ Step</button>
        <textarea name="notes" placeholder="Notes" value={f.notes} onChange={on('notes')} />
        {r && <input name="note" placeholder="Change note" value={f.note} onChange={on('note')} required />}
        <button className="primary" disabled={saving}>{newestId ? 'Save anyway' : 'Save'}</button>
        <Msg text={msg} />
      </form>
    </>
  );
}
