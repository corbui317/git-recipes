import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fetchCover } from '../lib/api';
import { ingRow, stepRow, toContent, type IngRow, type StepRow } from '../lib/recipeForm';
import { shrink } from '../lib/photo';
import { useAct, useLoad } from '../hooks';
import { Msg, Waiting } from '../Shell';
import { IngredientRows, StepRows } from './Rows';
import type { Draft, RecipeFull } from '../lib/types';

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
        <IngredientRows rows={ings} set={setIngs} />
        <h2>Steps</h2>
        <StepRows rows={steps} set={setSteps} />
        <textarea name="notes" placeholder="Notes" value={f.notes} onChange={on('notes')} />
        {r && <input name="note" placeholder="Change note" value={f.note} onChange={on('note')} required />}
        <button className="primary" disabled={saving}>{newestId ? 'Save anyway' : 'Save'}</button>
        <Msg text={msg} />
      </form>
    </>
  );
}
