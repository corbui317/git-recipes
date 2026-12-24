// The editor's Ingredient and Step rows, shared by the Recipe editor and Cook mode.
import { useRef } from 'react';
import { ingRow, moveRow, stepRow, type IngRow, type StepRow } from '../lib/recipeForm';

// Ingredients and Steps are rows with ids that stay with the row.
function Rows<T extends { id: string }>({ rows, set, render, className }: { rows: T[]; set: (r: T[]) => void; render: (r: T, patch: (p: Partial<T>) => void) => React.ReactNode; className?: string }) {
  const dragged = useRef<number | null>(null);
  return <div>{rows.map((row, i) => (
    <div key={row.id} className={`ed ${className ?? ''}`} draggable
      onDragStart={() => { dragged.current = i; }}
      onDragOver={(e) => { if (dragged.current !== null) e.preventDefault(); }}
      onDrop={(e) => { if (dragged.current === null || dragged.current === i) return; e.preventDefault(); set(moveRow(rows, dragged.current, i)); dragged.current = null; }}>
      {render(row, (p) => set(rows.map((x, j) => (j === i ? { ...x, ...p } : x))))}
      <span>
        <button type="button" aria-label="Move up" onClick={() => set(moveRow(rows, i, i - 1))}>▲</button>
        <button type="button" aria-label="Move down" onClick={() => set(moveRow(rows, i, i + 1))}>▼</button>
        <button type="button" aria-label="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}>✕</button>
      </span>
    </div>
  ))}</div>;
}

export const IngredientRows = ({ rows, set }: { rows: IngRow[]; set: (r: IngRow[]) => void }) => <>
  <Rows rows={rows} set={set} render={(i, p) => <>
    <input className="amt" placeholder="200 or a pinch" aria-label="Amount" value={i.amt} onChange={(e) => p({ amt: e.target.value })} />
    <input className="unit" placeholder="unit" aria-label="Unit" value={i.unit} onChange={(e) => p({ unit: e.target.value })} />
    <input className="item" placeholder="item" aria-label="Item" value={i.item} onChange={(e) => p({ item: e.target.value })} />
  </>} />
  <button type="button" onClick={() => set([...rows, ingRow()])}>+ Ingredient</button>
</>;

export const StepRows = ({ rows, set }: { rows: StepRow[]; set: (r: StepRow[]) => void }) => <>
  <Rows rows={rows} className="step" set={set} render={(s, p) => <textarea rows={2} aria-label="Step" value={s.text} onChange={(e) => p({ text: e.target.value })} />} />
  <button type="button" onClick={() => set([...rows, stepRow()])}>+ Step</button>
</>;
