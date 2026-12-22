import { useState } from 'react';
import { api } from '../../lib/api';
import { useAct, useLoad } from '../../hooks';
import { Msg, Waiting } from '../../Shell';
import { SideBySide } from './SideBySide';
import type { Change, Version, RecipeFull } from '../../lib/types';

export function CompareTab({ r, id }: { r: RecipeFull; id: string }) {
  const { data: lines, error } = useLoad(() => Promise.all([{ id: null as number | null, name: 'Main line' }, ...r.branches].map(async (b) => ({ b, vs: await api<Version[]>('GET', `/recipes/${id}/versions${b.id ? `?branch=${b.id}` : ''}`) }))), [id]);
  const [pair, setPair] = useState<{ from?: string; to?: string }>({});
  const [changes, setChanges] = useState<Change[]>();
  const { msg, run } = useAct();
  if (!lines) return <Waiting error={error} />;
  const all = lines.flatMap(({ b, vs }) => vs.map((v) => ({ v, label: `${b.name} #${v.n} ${v.note}` })));
  const from = pair.from ?? String(all[Math.min(1, all.length - 1)]?.v.id), to = pair.to ?? String(all[0]?.v.id);
  const opts = all.map(({ v, label }, i) => <option key={i} value={v.id}>{label}</option>);
  return (
    <>
      <h2>Compare</h2>
      <form id="cmp" className="row" onSubmit={(e) => { e.preventDefault(); run(async () => setChanges((await api('GET', `/recipes/${id}/compare?from=${from}&to=${to}`)).changes)); }}>
        <select name="from" value={from} onChange={(e) => setPair({ ...pair, from: e.target.value })}>{opts}</select>
        <select name="to" value={to} onChange={(e) => setPair({ ...pair, to: e.target.value })}>{opts}</select>
        <button>Compare</button>
      </form>
      {msg && <Msg text={msg} />}
      <div id="out">{changes && <SideBySide changes={changes} />}</div>
    </>
  );
}
