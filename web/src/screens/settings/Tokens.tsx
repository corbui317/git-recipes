import { useState } from 'react';
import { api } from '../../lib/api';
import { SCOPES } from '../../lib/format';
import { useAct, useLoad } from '../../hooks';
import { Waiting } from '../../Shell';
import { Copy, Page } from './common';

type Token = { id: number; name: string; scopes: Record<string, string>; expiresAt: string; lastUsedAt?: string };
const LEVEL: Record<string, string> = { see: 'See', change: 'Change' };
const AREA = (s: string) => ({ recipes: 'Recipes', cooklog: 'Cook log', shopping: 'Shopping list', favourites: 'Favourites' } as Record<string, string>)[s] ?? s;

export function Tokens() {
  const { data: toks, error, reload } = useLoad(() => api<Token[]>('GET', '/tokens'), []);
  const { msg, run, form } = useAct(reload);
  const [open, setOpen] = useState(false), [tok, setTok] = useState('');
  if (!toks) return <Waiting error={error} />;
  return <Page title="API tokens" msg={msg || error}>
    <p className="muted">For scripts and Claude. A token can see or change only what you choose, never admin pages, deleting recipes or Settings. <a href="https://github.com/corbui317/git-recipes/blob/main/api/openapi.yaml" target="_blank" rel="noreferrer">API reference</a></p>
    <div className="panel">
      {toks.map((t) => <div className="item" key={t.id}><div className="grow"><div className="name">{t.name}</div>
        <div>{SCOPES.filter((s) => t.scopes[s] !== 'off').map((s) => <span className="chip" key={s}>{AREA(s)} · {LEVEL[t.scopes[s]] ?? t.scopes[s]}</span>)}</div>
        <span className="muted">Expires {t.expiresAt.slice(0, 10)} · {t.lastUsedAt ? 'last used ' + t.lastUsedAt.slice(0, 10) : 'never used'}</span></div>
        <button className="link" onClick={() => confirm('Revoke this token? Anything using it stops working.') && run(() => api('DELETE', `/tokens/${t.id}`))}>Revoke</button></div>)}
      {!toks.length && <p className="muted">None yet.</p>}
      {!open && <button onClick={() => { setOpen(true); setTok(''); }}>New token</button>}
    </div>
    {open && <form className="panel stack" onSubmit={form(({ name, days, ...scopes }) => run(async () => {
      setTok((await api('POST', '/tokens', { name, days: Number(days), scopes })).token); setOpen(false);
    }))}>
      <h3>New token</h3>
      <input name="name" aria-label="Token name" placeholder="Token name" required />
      <table className="scopes"><thead><tr><th>Area</th><th>No access</th><th>See</th><th>Change</th></tr></thead>
        <tbody>{SCOPES.map((s) => <tr key={s}><td>{AREA(s)}</td>{['off', 'see', 'change'].map((l) =>
          <td key={l}><input type="radio" name={s} value={l} defaultChecked={l === 'off'} aria-label={`${AREA(s)}: ${l === 'off' ? 'no access' : l}`} /></td>)}</tr>)}</tbody></table>
      <label>Expires in <select name="days" defaultValue="90"><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label>
      <div className="row"><button className="primary">Make token</button><button type="button" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>}
    {tok && <div className="panel"><p><b>Copy it now. It won't be shown again.</b></p><Copy value={tok} /></div>}
  </Page>;
}
