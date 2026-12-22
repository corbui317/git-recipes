import { amount, mins } from '../../lib/format';
import type { Content } from '../../lib/types';

export const Page = ({ c }: { c: Content }) => (
  <>
    <p className="muted">{mins(c)}</p>
    <div className="cols">
      <div><h2>Ingredients</h2><ul>{c.ingredients.map((i) => <li key={i.id}><span className="amt">{amount(i)}</span> {i.item}</li>)}</ul></div>
      <div><h2>Steps</h2><ol className="steps">{c.steps.map((s) => <li key={s.id}>{s.text}</li>)}</ol></div>
    </div>
    {c.notes && <p><b>Notes.</b> {c.notes}</p>}
  </>
);
