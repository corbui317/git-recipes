import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, coverUrl } from '../lib/api';
import { changeLabel, show, today } from '../lib/format';
import { shrink } from '../lib/photo';
import { useLoad } from '../hooks';
import { Msg } from '../Shell';
import { Page } from './Recipe';
import { TreeGraph } from './TreeGraph';
import type { TreeLine, TreeVersion } from '../lib/tree';
import type { Category, Change, Version, RecipeFull, Content } from '../lib/types';

type Choices = Record<string, string>;
export function SideBySide({ changes, pick, choices, setChoice }: { changes: Change[]; pick?: boolean; choices?: Choices; setChoice?: (k: string, v: string) => void }) {
  if (!changes.length) return <p>No changes.</p>;
  return <>{changes.map((c) => (
    <div className="side" key={c.key}>
      <div><del>{show(c.from)}</del></div><div><ins>{show(c.to)}</ins></div>
      <small>{changeLabel(c)}</small>
      {pick && <select value={choices?.[c.key] ?? ''} onChange={(e) => setChoice?.(c.key, e.target.value)}>
        {c.conflict ? <><option value="">Conflict: choose</option><option value="ours">keep mine</option><option value="theirs">take theirs</option></> : <><option value="theirs">take</option><option value="ours">skip</option></>}
      </select>}
    </div>
  ))}</>;
}

type Props = { r: RecipeFull; id: string; reload: () => void };
const qs = (b: unknown) => (b ? `?branch=${b}` : '');

type Tree = { versions: TreeVersion[]; lines: TreeLine[]; next: number | null; pulls: number[] };

export function HistoryTab({ r, id, reload }: Props) {
  const [tree, setTree] = useState<Tree>();
  const [only, setOnly] = useState('');
  const [sel, setSel] = useState<TreeVersion>();
  const [out, setOut] = useState<{ title: string; body: React.ReactNode }>();
  const [msg, setMsg] = useState('');
  const [n, setN] = useState(0);
  const guard = (fn: () => Promise<unknown>) => fn().catch((e) => setMsg(e.message));
  useEffect(() => { guard(async () => setTree(await api<Tree>('GET', `/recipes/${id}/tree`))); }, [id, n, r.version.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!tree) return msg ? <Msg text={msg} /> : null;
  const older = () => guard(async () => {
    const t = await api<Tree>('GET', `/recipes/${id}/tree?before=${tree.next}`);
    setTree({ ...t, versions: [...tree.versions, ...t.versions], pulls: [...tree.pulls, ...t.pulls] });
  });
  const open = sel && tree.lines.find((l) => l.id === sel.line)?.merged === false;
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>History</h2>
        <label className="row">Show <select value={only} aria-label="Which lines" onChange={(e) => setOnly(e.target.value)}>
          <option value="">All lines</option>{tree.lines.map((l) => <option key={l.id ?? ''} value={l.id ?? ''}>{l.name} only</option>)}
        </select></label>
      </div>
      <p className="muted small">Newest at the top. Hollow dots are merges.</p>
      <TreeGraph versions={tree.versions} lines={tree.lines} pulls={tree.pulls} only={only} sel={sel?.id ?? null} onPick={setSel} />
      {tree.next !== null && <div className="row" style={{ justifyContent: 'center', marginTop: '.8rem' }}><button onClick={older}>Show older</button></div>}
      {msg && <Msg text={msg} />}
      {sel && (
        <div className="detail">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><b>#{sel.n} {sel.note}</b><div className="muted small">{sel.authorName} · {sel.createdAt.slice(0, 10)}</div></div>
            <button className="link" onClick={() => setSel(undefined)}>Close</button>
          </div>
          <div className="row" style={{ marginTop: '.6rem' }}>
            <button className="primary" onClick={() => guard(async () => { const x = await api<Version>('GET', `/recipes/${id}/versions/${sel.id}`); setOut({ title: `Version ${x.n} (read-only)`, body: <Page c={x.content} /> }); })}>View this version</button>
            <button disabled={!sel.parents.length} onClick={() => guard(async () => { const d = await api('GET', `/recipes/${id}/compare?from=${sel.parents[0]}&to=${sel.id}`); setOut({ title: 'Comparison', body: <SideBySide changes={d.changes} /> }); })}>Compare with the one before</button>
            {r.canEdit && open && <button onClick={() => guard(async () => {
              const note = prompt('Change note', 'Restored an older version');
              if (note) { await api('POST', `/recipes/${id}/restore`, { versionId: sel.id, note, branch: sel.line ?? undefined }); setSel(undefined); setN(n + 1); reload(); }
            })}>Restore</button>}
          </div>
        </div>
      )}
      <div id="out">{out && <><h2>{out.title}</h2>{out.body}</>}</div>
    </>
  );
}

export function CompareTab({ r, id }: Omit<Props, "reload">) {
  const { data: lines } = useLoad(() => Promise.all([{ id: '' as number | '', name: 'Main line' }, ...r.branches].map(async (b) => ({ b, vs: await api<Version[]>('GET', `/recipes/${id}/versions${qs(b.id)}`) }))), [id]);
  const [pair, setPair] = useState<{ from?: string; to?: string }>({});
  const [changes, setChanges] = useState<Change[]>();
  if (!lines) return null;
  const all = lines.flatMap(({ b, vs }) => vs.map((v) => ({ v, label: `${b.name} #${v.n} ${v.note}` })));
  const from = pair.from ?? String(all[Math.min(1, all.length - 1)]?.v.id), to = pair.to ?? String(all[0]?.v.id);
  const opts = all.map(({ v, label }, i) => <option key={i} value={v.id}>{label}</option>);
  return (
    <>
      <h2>Compare</h2>
      <form id="cmp" className="row" onSubmit={async (e) => { e.preventDefault(); setChanges((await api('GET', `/recipes/${id}/compare?from=${from}&to=${to}`)).changes); }}>
        <select name="from" value={from} onChange={(e) => setPair({ ...pair, from: e.target.value })}>{opts}</select>
        <select name="to" value={to} onChange={(e) => setPair({ ...pair, to: e.target.value })}>{opts}</select>
        <button>Compare</button>
      </form>
      <div id="out">{changes && <SideBySide changes={changes} />}</div>
    </>
  );
}

export function BranchesTab({ r, id, merged, reload }: Props & { merged: boolean }) {
  const nav = useNavigate(), f = r.fork;
  const [msg, setMsg] = useState('');
  const [inc, setInc] = useState<{ url: string; changes: Change[] }>();
  const [choices, setChoices] = useState<Choices>({});
  const [note, setNote] = useState('');
  const guard = (fn: () => Promise<unknown>) => fn().catch((e) => setMsg(e.message));
  const resolve = (url: string) => guard(async () => {
    const m = await api('GET', url);
    setChoices(Object.fromEntries(m.changes.map((c: Change) => [c.key, c.conflict ? '' : 'theirs'])));
    setInc({ url, changes: m.changes });
  });
  return (
    <>
      <h2>Branches</h2>
      <p>Line: <select id="br" value={r.branch ?? ''} onChange={(e) => nav(`/recipe/${id}?` + new URLSearchParams({ ...(e.target.value ? { branch: e.target.value } : {}), tab: 'branches' }))}>
        <option value="">Main line</option>{r.branches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.merged ? ' (merged)' : ''}</option>)}
      </select></p>
      {r.canEdit && !merged && (
        <div className="row">
          <button onClick={() => guard(async () => { const name = prompt('Branch name'); if (name) nav(`/recipe/${id}?branch=${(await api('POST', `/recipes/${id}/branches`, { name })).id}&tab=branches`); })}>Start branch</button>
          {r.branch && <><button onClick={() => resolve(`/recipes/${id}/branches/${r.branch}/merge`)}>Merge branch</button>
            <button onClick={() => guard(async () => { await api('DELETE', `/recipes/${id}/branches/${r.branch}`); nav(`/recipe/${id}`); })}>Throw away branch</button></>}
          {f && !f.originalDeleted && f.newVersions > 0 && <button onClick={() => resolve(`/recipes/${id}/pull`)}>Pull from Original</button>}
        </div>
      )}
      {msg && <Msg text={msg} />}
      <div id="out">{inc && <>
        <h2>Incoming changes</h2>
        <SideBySide changes={inc.changes} pick choices={choices} setChoice={(k, v) => setChoices({ ...choices, [k]: v })} />
        <input id="note" placeholder="Change note" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="primary" onClick={() => guard(async () => { await api('POST', inc.url, { note, choices }); nav(`/recipe/${id}`); reload(); })}>Save</button>
      </>}</div>
    </>
  );
}

type LogEntry = { id: number; date: string; cookName: string; versionN: number; branchName?: string; note: string; canEdit: boolean; canDelete: boolean };
export function LogTab({ id }: { id: string }) {
  const { data: log, reload } = useLoad(() => api<LogEntry[]>('GET', `/recipes/${id}/cooklog`), [id]);
  const [msg, setMsg] = useState('');
  if (!log) return null;
  const guard = (fn: () => Promise<unknown>) => fn().then(reload, (e) => setMsg(e.message));
  return (
    <>
      <h2>Cook log</h2>
      <ul>
        {log.map((e) => (
          <li key={e.id}><b>{e.date}</b> · {e.cookName} · version {e.versionN}{e.branchName ? ' on ' + e.branchName : ''}<br />{e.note}{' '}
            {e.canEdit && <button className="link" onClick={() => guard(async () => { const note = prompt('Note', e.note); if (note) await api('PUT', `/recipes/${id}/cooklog/${e.id}`, { note }); })}>edit</button>}{' '}
            {e.canDelete && <button className="link" onClick={() => guard(async () => { if (confirm('Delete this entry?')) await api('DELETE', `/recipes/${id}/cooklog/${e.id}`); })}>delete</button>}</li>
        ))}
        {!log.length && <li className="muted">Nobody has logged cooking this yet.</li>}
      </ul>
      <form id="lf" className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; guard(async () => { await api('POST', `/recipes/${id}/cooklog`, Object.fromEntries(new FormData(f))); f.reset(); }); }}>
        <input type="date" name="date" defaultValue={today()} /><input name="note" placeholder="How did it go?" required style={{ flex: '1 1 14rem' }} /><button className="primary">Add entry</button>
      </form>
      {msg && <Msg text={msg} />}
    </>
  );
}

// The Recipe's own Settings tab: cover photo, labels, contributors, delete.
export function LabelsTab({ r, id, reload }: Props) {
  const nav = useNavigate();
  const { data } = useLoad(() => Promise.all([api<Category[]>('GET', '/categories'), r.canManage ? api<{ id: number; name: string }[]>('GET', '/users') : Promise.resolve([])]), [id]);
  const [msg, setMsg] = useState('');
  const [labels, setLabels] = useState({ cat: String(r.category?.id ?? ''), tags: r.tags.join(', ') });
  if (!data) return null;
  const [cats, cooks] = data;
  const addable = cooks.filter((u) => u.id !== r.ownerId && !r.contributors.some((k) => k.id === u.id));
  const guard = (fn: () => Promise<unknown>) => fn().then(reload, (e) => setMsg(e.message));
  return (
    <>
      <h2>Cover photo</h2>
      <div className="row">
        {r.coverAt ? <img alt="" src={coverUrl(id, r.coverAt)} style={{ height: '6rem', borderRadius: 8 }} /> : <span className="muted">None yet</span>}
        <label className="row"><span>{r.coverAt ? 'Replace' : 'Add'} photo</span>
          <input type="file" id="photo" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) guard(async () => api('PUT', `/recipes/${id}/cover`, await shrink(file), 'image/jpeg')); }} /></label>
        {r.coverAt && <button onClick={() => guard(() => api('DELETE', `/recipes/${id}/cover`))}>Remove photo</button>}
      </div>
      <h2>Category and tags</h2>
      <form id="lab" className="row" onSubmit={(e) => { e.preventDefault(); guard(() => api('PUT', `/recipes/${id}/labels`, { categoryId: labels.cat ? Number(labels.cat) : null, tags: labels.tags.split(',').map((t) => t.trim()).filter(Boolean) })); }}>
        <select name="cat" value={labels.cat} onChange={(e) => setLabels({ ...labels, cat: e.target.value })}><option value="">No category</option>{cats.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>
        <input name="tags" placeholder="Tags, comma separated" value={labels.tags} onChange={(e) => setLabels({ ...labels, tags: e.target.value })} /><button>Save labels</button>
      </form>
      {r.canManage && <>
        <h2>Contributors</h2>
        <ul>{r.contributors.map((u) => <li key={u.id}>{u.name} <button className="link" onClick={() => guard(() => api('DELETE', `/recipes/${id}/contributors/${u.id}`))}>remove</button></li>)}{!r.contributors.length && <li>None</li>}</ul>
        {addable.length > 0 && <form id="addc" className="row" onSubmit={(e) => { e.preventDefault(); const u = new FormData(e.currentTarget).get('u'); guard(() => api('PUT', `/recipes/${id}/contributors/${u}`)); }}>
          <select name="u">{addable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select><button>Add contributor</button></form>}
        <h2>Delete</h2>
        <button onClick={() => guard(async () => { if (confirm('Delete this recipe and all its history?')) { await api('DELETE', `/recipes/${id}`); nav('/'); } })}>Delete recipe</button>
      </>}
      {msg && <Msg text={msg} />}
    </>
  );
}
export type { Content };
