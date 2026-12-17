import { layoutTree, type TreeLine, type TreeVersion } from '../lib/tree';

const ROW = 58, LANE = 26, X0 = 18;
// Main line is the accent; Branches cycle through neutral colours (green and red stay for Comparison).
const colour = (lane: number) => (lane === 0 ? 'var(--accent)' : `var(--l${((lane - 1) % 3) + 1})`);

export function TreeGraph({ versions, lines, pulls, only, sel, onPick }: {
  versions: TreeVersion[]; lines: TreeLine[]; pulls: number[]; only: string; sel: number | null; onPick: (v: TreeVersion) => void;
}) {
  const { lane, edges, lanes } = layoutTree(versions, pulls);
  const shown = versions.filter((v) => !only || String(v.line ?? '') === only);
  const idx = new Map(shown.map((v, i) => [v.id, i]));
  const L = (v: TreeVersion) => (only ? 0 : lane.get(v.id)!);
  const w = X0 * 2 + ((only ? 1 : lanes) - 1) * LANE, h = shown.length * ROW;
  const x = (l: number) => X0 + (only ? 0 : l) * LANE, y = (i: number) => i * ROW + ROW / 2;
  const name = (line: number | null) => lines.find((l) => l.id === line)?.name ?? 'Main line';
  const newest = new Map<number | null, number>();
  for (const v of shown) if (!newest.has(v.line)) newest.set(v.line, v.id);
  return (
    <div className="tree" role="group" aria-label="Version tree, newest at the top">
      <svg width={w} height={h} aria-hidden="true">
        {edges.map((e, k) => {
          const i = idx.get(e.from), j = e.to === null ? shown.length : idx.get(e.to);
          if (i === undefined || j === undefined) return null;
          const x1 = x(e.fromLane), x2 = x(e.toLane), y1 = y(i), y2 = e.to === null ? h : y(j);
          const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : e.second
            ? `M${x1} ${y1}C${x1} ${y1 + ROW * .6} ${x2} ${y1 + ROW * .2} ${x2} ${y1 + ROW}V${y2}`
            : `M${x1} ${y1}V${y2 - ROW}C${x1} ${y2 - ROW * .2} ${x2} ${y2 - ROW * .6} ${x2} ${y2}`;
          return <path key={k} d={d} fill="none" stroke={colour(e.second ? e.toLane : e.fromLane)} strokeWidth="2.5" strokeLinecap="round" />;
        })}
        {shown.map((v, i) => {
          const c = colour(lane.get(v.id)!), merge = v.parents.length > 1 && !pulls.includes(v.id);
          return <g key={v.id}>
            <circle cx={x(L(v))} cy={y(i)} r={merge ? 8 : 6.5} fill={merge ? 'var(--paper)' : c} stroke={c} strokeWidth={merge ? 3 : 0} />
            {sel === v.id && <circle cx={x(L(v))} cy={y(i)} r="11" fill="none" stroke="var(--ink)" strokeWidth="1.5" />}
          </g>;
        })}
      </svg>
      <div className="rows">{shown.map((v) => {
        const l = lines.find((q) => q.id === v.line), pull = pulls.includes(v.id), merge = v.parents.length > 1 && !pull;
        return (
          <div key={v.id} className={'vr' + (sel === v.id ? ' sel' : '')} tabIndex={0} role="button" aria-pressed={sel === v.id}
            onClick={() => onPick(v)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(v); } }}>
            <div className="t"><b>#{v.n}</b> {pull && '↓ '}{v.note}
              {v.line !== null && newest.get(v.line) === v.id && <span className="lane" style={{ background: colour(lane.get(v.id)!) }}>{name(v.line)}{l?.merged ? ' · merged' : ''}</span>}</div>
            <div className="m">{v.authorName} · {v.createdAt.slice(0, 10)} · {name(v.line)}{merge ? ' · merge' : ''}{pull ? ' · came in from the Original' : ''}</div>
          </div>
        );
      })}</div>
    </div>
  );
}
