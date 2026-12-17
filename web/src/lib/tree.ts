export type TreeVersion = { id: number; n: number; note: string; authorName: string; createdAt: string; line: number | null; parents: number[] };
export type TreeLine = { id: number | null; name: string; merged: boolean };
export type Edge = { from: number; to: number | null; fromLane: number; toLane: number; second: boolean };

// Lanes for the tree. `versions` is newest first, the loaded page of a Recipe's history. Main line is lane 0; a Branch takes
// the lowest free lane from its first loaded Version until the Main line Version that merges it (open ones keep it to the top).
// A parent outside the page gives an edge with `to: null` that runs to the bottom, so its lane is held from the bottom up.
// A Pull's second parent is another Recipe, so it has no edge.
export function layoutTree(versions: TreeVersion[], pulls: number[] = []) {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const lane = new Map<number, number>(); // version id -> lane
  const owner = new Map<number | null, number>([[null, 0]]); // line -> lane
  const offLane = new Map<number, number>(); // merge id -> lane of its second edge when that parent is on an older page
  const taken: unknown[] = [null];
  const free = () => { let l = 1; while (taken[l] !== undefined) l++; return l; };
  const isMerge = (v: TreeVersion) => v.parents[1] !== undefined && !pulls.includes(v.id);
  const oldest = [...versions].reverse();
  // Edges that run off the bottom are already there at the bottom row, so their lanes are claimed before any other.
  const seen = new Set<number | null>([null]);
  for (const v of oldest) {
    if (!seen.has(v.line)) { seen.add(v.line); if (!byId.has(v.parents[0])) { const l = free(); taken[l] = v.line; owner.set(v.line, l); } }
    if (isMerge(v) && !byId.has(v.parents[1])) { const l = free(); taken[l] = -v.id; offLane.set(v.id, l); }
  }
  for (const v of oldest) {
    if (!owner.has(v.line)) { const l = free(); taken[l] = v.line; owner.set(v.line, l); }
    lane.set(v.id, owner.get(v.line)!);
    if (!isMerge(v)) continue;
    if (offLane.has(v.id)) { taken[offLane.get(v.id)!] = undefined; continue; }
    const second = byId.get(v.parents[1])!;
    if (second.line !== null && owner.has(second.line)) { taken[owner.get(second.line)!] = undefined; owner.delete(second.line); }
  }
  const edges: Edge[] = [];
  for (const v of versions) {
    v.parents.forEach((pid, i) => {
      if (i === 1 && !isMerge(v)) return;
      const p = byId.get(pid), fromLane = lane.get(v.id)!;
      edges.push({ from: v.id, to: p ? pid : null, fromLane, toLane: p ? lane.get(pid)! : i === 1 ? offLane.get(v.id)! : fromLane, second: i === 1 });
    });
  }
  return { lane, edges, lanes: Math.max(1, ...lane.values(), ...edges.map((e) => e.toLane)) + 1 };
}
