// Gives each edited line the id of the line it came from, so Comparison and Merge see edits, not remove + add.
// Unchanged lines match by key anywhere; a changed line takes an unmatched old id from between its matched neighbours.
// shortcut: an insert and an edit in the same gap pair up in order, so the insert may take the edited line's id; move to per-line inputs if that bites.
export function keepIds(old, next, key) {
  const used = new Set(), idx = next.map(() => -1);
  next.forEach((x, j) => {
    const i = old.findIndex((o, i) => !used.has(i) && key(o) === key(x));
    if (i >= 0) { used.add(i); idx[j] = i; }
  });
  next.forEach((x, j) => {
    if (idx[j] >= 0) return;
    const lo = idx.slice(0, j).findLast((i) => i >= 0) ?? -1, hi = idx.slice(j + 1).find((i) => i >= 0) ?? old.length;
    for (let i = lo + 1; i < hi; i++) if (!used.has(i)) { used.add(i); idx[j] = i; break; }
  });
  return next.map((x, j) => ({ ...x, id: idx[j] >= 0 ? old[idx[j]].id : undefined }));
}
