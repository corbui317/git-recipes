import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAct } from '../../hooks';
import { Msg } from '../../Shell';
import { SideBySide, type Choices } from './SideBySide';
import type { Change, RecipeFull } from '../../lib/types';

// Give this a key of the Branch, so incoming changes never outlive the Branch they were read for.
export function BranchesTab({ r, id, merged, reload }: { r: RecipeFull; id: string; merged: boolean; reload: () => void }) {
  const nav = useNavigate(), f = r.fork;
  const { msg, run } = useAct();
  const [inc, setInc] = useState<{ url: string; changes: Change[] }>();
  const [choices, setChoices] = useState<Choices>({});
  const [note, setNote] = useState('');
  const resolve = (url: string) => run(async () => {
    const m = await api('GET', url);
    setChoices(Object.fromEntries(m.changes.map((c: Change) => [c.key, c.conflict ? '' : 'theirs'])));
    setInc({ url, changes: m.changes });
  });
  const branchName = r.branches.find((b) => b.id === r.branch)?.name;
  return (
    <>
      <h2>Branches</h2>
      <p>Line: <select id="br" value={r.branch ?? ''} onChange={(e) => nav(`/recipe/${id}?` + new URLSearchParams({ ...(e.target.value ? { branch: e.target.value } : {}), tab: 'branches' }))}>
        <option value="">Main line</option>{r.branches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.merged ? ' (merged)' : ''}</option>)}
      </select></p>
      {r.canEdit && !merged && (
        <div className="row">
          <button onClick={() => run(async () => { const name = prompt('Branch name'); if (name) nav(`/recipe/${id}?branch=${(await api('POST', `/recipes/${id}/branches`, { name })).id}&tab=branches`); })}>Start branch</button>
          {r.branch && <><button onClick={() => resolve(`/recipes/${id}/branches/${r.branch}/merge`)}>Merge branch</button>
            <button onClick={() => run(async () => {
              if (!confirm(`Throw away the branch "${branchName}"? Its Versions and Cook log entries are deleted too.`)) return;
              await api('DELETE', `/recipes/${id}/branches/${r.branch}`); nav(`/recipe/${id}`);
            })}>Throw away branch</button></>}
          {f && !f.originalDeleted && f.newVersions > 0 && <button onClick={() => resolve(`/recipes/${id}/pull`)}>Pull from Original</button>}
        </div>
      )}
      {msg && <Msg text={msg} />}
      <div id="out">{inc && <>
        <h2>Incoming changes</h2>
        <SideBySide changes={inc.changes} pick choices={choices} setChoice={(k, v) => setChoices({ ...choices, [k]: v })} />
        <input id="note" placeholder="Change note" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="primary" onClick={() => run(async () => { await api('POST', inc.url, { note, choices }); nav(`/recipe/${id}`); reload(); })}>Save</button>
      </>}</div>
    </>
  );
}
