import { amount, mins } from './format';
import type { Content } from './types';

export const shareUrl = (token: string) => `${location.origin}/#/shared/${token}`;

// The Recipe as plain text, for an email or a message.
export const recipeText = (c: Content, link?: string) => [
  c.title, mins(c),
  'Ingredients\n' + c.ingredients.map((i) => `- ${[amount(i), i.item].filter(Boolean).join(' ')}`).join('\n'),
  'Steps\n' + c.steps.map((s, n) => `${n + 1}. ${s.text}`).join('\n'),
  ...(c.notes ? ['Notes\n' + c.notes] : []),
  ...(link ? [link] : []),
].join('\n\n');

// shortcut: some mail apps cut a mailto: at about 2,000 characters, send from the server if long recipes arrive short.
// The link goes first here, so it survives that cut.
export const mailto = (c: Content, link?: string) =>
  `mailto:?subject=${encodeURIComponent(c.title)}&body=${encodeURIComponent(((link ? link + '\n\n' : '') + recipeText(c)).replace(/\r?\n/g, '\r\n'))}`;

export const fileName = (title: string) => (title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'recipe') + '.json';
