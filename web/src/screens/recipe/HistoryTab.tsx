import { useState } from 'react';
import { api } from '../../lib/api';
import { useAct, useLoad } from '../../hooks';
import { Msg, Waiting } from '../../Shell';
import { TreeGraph } from '../TreeGraph';
import { Page } from './Page';
import { SideBySide } from './SideBySide';
import type { TreeLine, TreeVersion } from '../../lib/tree';
import type { Version, RecipeFull } from '../../lib/types';

type Tree = { versions: TreeVersion[]; lines: TreeLine[]; next: number | null; pulls: number[] };

export function HistoryTab({ r, id, reload }: { r: RecipeFull; id: string; reload: () => void }) {
  const { data: first, error, reload: reloadTree } = useLoad(() => api<Tree>('GET', `/recipes/${id}/tree`), [id, r.version.id]);
  // The older pages belong to the first page they extend: a reload of that drops them.
  const [more, setMore] = useState<{ of: Tree; tree: Tree }>();
  const [only, setOnly] = useState('');
  const [sel, setSel] = useState<TreeVersion>();
  const [out, setOut] = useState<{ title: string; body: React.ReactNode }>();
  const { msg, run } = useAct();
  if (!first) return <Waiting error={error} />;
  const tree = more?.of === first ? more.tree : first;
  const older = () => run(async () => {
    const t = await api<Tree>('GET', `/recipes/${id}/tree?before=${tree.next}`);
    setMore({ of: first, tree: { ...t, versions: [...tree.versions, ...t.versions], pulls: [...tree.pulls, ...t.pulls] } });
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
      {(msg || error) && <Msg text={msg || error} />}
      {sel && (
        <div className="detail">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><b>#{sel.n} {sel.note}</b><div className="muted small">{sel.authorName} · {sel.createdAt.slice(0, 10)}</div></div>
            <button className="link" onClick={() => setSel(undefined)}>Close</button>
          </div>
          <div className="row" style={{ marginTop: '.6rem' }}>
            <button className="primary" onClick={() => run(async () => { const x = await api<Version>('GET', `/recipes/${id}/versions/${sel.id}`); setOut({ title: `Version ${x.n} (read-only)`, body: <Page c={x.content} /> }); })}>View this version</button>
            <button disabled={!sel.parents.length} onClick={() => run(async () => { const d = await api('GET', `/recipes/${id}/compare?from=${sel.parents[0]}&to=${sel.id}`); setOut({ title: 'Comparison', body: <SideBySide changes={d.changes} /> }); })}>Compare with the one before</button>
            {r.canEdit && open && <button onClick={() => run(async () => {
              const note = prompt('Change note', 'Restored an older version');
              if (note) { await api('POST', `/recipes/${id}/restore`, { versionId: sel.id, note, branch: sel.line ?? undefined }); setSel(undefined); reloadTree(); reload(); }
            })}>Restore</button>}
          </div>
        </div>
      )}
      <div id="out">{out && <><h2>{out.title}</h2>{out.body}</>}</div>
    </>
  );
}
