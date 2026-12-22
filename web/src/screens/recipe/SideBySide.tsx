import { changeLabel, show } from '../../lib/format';
import type { Change } from '../../lib/types';

export type Choices = Record<string, string>;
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
