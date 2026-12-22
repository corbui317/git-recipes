import type { Change, Content, Ingredient } from './types';

export const amount = (i: Pick<Ingredient, 'qty' | 'unit' | 'text'>) => (i.qty != null ? `${i.qty}${i.unit ? ' ' + i.unit : ''}` : i.text || '');
export const mins = (c: Pick<Content, 'prepMinutes' | 'cookMinutes' | 'servings'>) => `Prep ${c.prepMinutes ?? '–'} min · Cook ${c.cookMinutes ?? '–'} min · Serves ${c.servings}`;
export const today = () => new Date().toLocaleDateString('en-CA');

// One side of a Comparison row.
export const show = (v: any): string => (v == null || Array.isArray(v) ? '' : v.item !== undefined ? `${amount(v)} ${v.item}` : v.text !== undefined ? v.text : String(v));

export const changeLabel = (c: Pick<Change, 'key' | 'kind'>) => (c.key.endsWith('Order') ? `${c.key === 'stepOrder' ? 'steps' : 'ingredients'} reordered` : `${c.key.split(':')[0]} ${c.kind}`);

export const SCOPES = ['recipes', 'cooklog', 'shopping', 'favourites'] as const;
