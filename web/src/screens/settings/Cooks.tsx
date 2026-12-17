import { useState } from 'react';
import { api } from '../../lib/api';
import { useLoad } from '../../hooks';
import { useStore } from '../../store';
import type { Me } from '../../lib/types';
import { Copy, Page, useAct } from './common';

type Cook = { id: number; name: string; role: 'admin' | 'cook'; removed?: boolean; oidc?: boolean };

export function Cooks() {
  const me = useStore((s) => s.me) as Me;
  const { data: cooks, reload } = useLoad(() => api<Cook[]>('GET', '/users?removed=1'), []);
  const { msg, setMsg, run } = useAct(reload);
  const [link, setLink] = useState(''), [rlink, setRlink] = useState('');
  if (!cooks) return null;
  const who = (u: Cook) => u.id !== me.id && <> <button className="link" onClick={async () => {
    try { setLink(''); setRlink(location.origin + (await api('POST', `/users/${u.id}/reset`)).link); } catch (e: any) { setMsg(e.message); }
  }}>reset password</button> <button className="link" onClick={() => confirm('Remove this Cook? Their recipes stay.') && run(() => api('DELETE', `/users/${u.id}`))}>remove</button></>;
  return <Page title="Cooks" msg={msg}>
    <div className="panel">
      {cooks.map((u) => <div className="item" key={u.id}><span className="name grow">{u.name}</span>
        {u.removed ? <><span className="muted">(removed)</span> <button className="link" onClick={() => run(() => api('POST', `/users/${u.id}/restore`))}>restore</button></>
          : u.oidc ? <><span className="muted">{u.role === 'admin' ? 'Admin' : 'Cook'} · set by the provider</span>{who(u)}</>
          : <><select aria-label={`Role of ${u.name}`} value={u.role} onChange={(e) => run(() => api('PATCH', `/users/${u.id}`, { role: e.target.value }))}><option value="cook">Cook</option><option value="admin">Admin</option></select>{who(u)}</>}</div>)}
      <button onClick={() => run(async () => { setRlink(''); setLink(location.origin + (await api('POST', '/invites')).link); })}>Create invite link</button>
      {link && <><p>Send this link to the new Cook (works once, for 7 days):</p><Copy value={link} button={false} /></>}
      {rlink && <><p>Send this link to the Cook (works once, for 1 hour):</p><Copy value={rlink} /></>}
    </div>
  </Page>;
}
