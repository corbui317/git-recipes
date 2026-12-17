export type TreeVersion = { id: number; n: number; note: string; authorName: string; createdAt: string; line: number | null; parents: number[] };
export type TreeLine = { id: number | null; name: string; merged: boolean };
export type Edge = { from: number; to: number | null; fromLane: number; toLane: number; second: boolean };

// Lanes for the tree. `versions` is newest first, the loaded page of a Recipe's history. Main line is lane 0; a Branch takes
// the lowest free lane from its first loaded Version until the Main line Version that merges it (open ones keep it to the top).
// A parent outside the page gives an edge with `to: null` that runs to the bottom. A Pull's second parent is another Recipe, so it has no edge.
// shortcut: a Merge whose Branch Versions are all on older pages sends its second edge to the lowest lane that isn't its own; fine until Branches are drawn across pages.
export function layoutTree(versions: TreeVersion[], pulls: number[] = []) {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const lane = new Map<number, number>(); // version id -> lane
  const owner = new Map<number | null, number>([[null, 0]]); // line -> lane
  const taken: (number | null | undefined)[] = [null];
  for (const v of [...versions].reverse()) {
    if (!owner.has(v.line)) {
      let l = 1; while (taken[l] !== undefined) l++;
      taken[l] = v.line; owner.set(v.line, l);
    }
    lane.set(v.id, owner.get(v.line)!);
    const second = v.parents[1] === undefined || pulls.includes(v.id) ? undefined : byId.get(v.parents[1]);
    if (second && second.line !== null) { taken[owner.get(second.line)!] = undefined; owner.delete(second.line); }
  }
  const edges: Edge[] = [];
  for (const v of versions) {
    v.parents.forEach((pid, i) => {
      if (i === 1 && pulls.includes(v.id)) return;
      const p = byId.get(pid), fromLane = lane.get(v.id)!;
      edges.push({ from: v.id, to: p ? pid : null, fromLane, toLane: p ? lane.get(pid)! : i === 1 ? (fromLane === 1 ? 2 : 1) : fromLane, second: i === 1 });
    });
  }
  return { lane, edges, lanes: Math.max(1, ...lane.values(), ...edges.map((e) => e.toLane)) + 1 };
}
