import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { SCOPES } from '../lib/format';
import { getPasskey, makePasskey, passkeysOk, prompted } from '../lib/passkey';
import { applyTheme } from '../lib/theme';
import { useLoad } from '../hooks';
import { useStore } from '../store';
import type { AuthConfig, Category, Me } from '../lib/types';

type Token = { id: number; name: string; scopes: Record<string, string>; expiresAt: string; lastUsedAt?: string };
type Passkey = { id: string; name: string; createdAt: string; lastUsedAt?: string };
type Cook = { id: number; name: string; role: 'admin' | 'cook'; removed?: boolean; oidc?: boolean };
type Server = { passwordLogin: boolean; oidc: { configured: boolean; label?: string } };
type Event = { at: string; kind: string; actor?: string; target?: string; ip?: string; detail?: unknown };
type Log = { enabled: boolean; events: Event[] };

const load = async (admin: boolean) => {
  const [toks, cfg] = await Promise.all([api<Token[]>('GET', '/tokens'), api<AuthConfig>('GET', '/auth/config')]);
  const pkOn = passkeysOk() && !!cfg.passkeys, pks = pkOn ? await api<Passkey[]>('GET', '/passkeys') : [];
  const adminData = admin ? await Promise.all([api<Cook[]>('GET', '/users?removed=1'), api<Category[]>('GET', '/categories'), api<Server>('GET', '/settings/server'), api<Log>('GET', '/audit?limit=100')]) : null;
  return { toks, pkOn, pks, adminData };
};

// A link or token in a read-only box with a Copy button. Clipboard needs HTTPS; on plain HTTP just select the text so Ctrl/Cmd+C works.
function Copy({ value, button }: { value: string; button?: boolean }) {
  const el = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('Copy');
  return <><input ref={el} readOnly value={value} />{button !== false && <> <button onClick={() => { el.current?.select(); (navigator.clipboard?.writeText(value) ?? Promise.reject()).then(() => setLabel('Copied'), () => setLabel('Press Ctrl+C')); }}>{label}</button></>}</>;
}

export function Settings() {
  const me = useStore((s) => s.me) as Me, setMe = useStore((s) => s.setMe), nav = useNavigate();
  const admin = me.role === 'admin';
  const { data, reload } = useLoad(() => load(admin), []);
  const [msg, setMsg] = useState('');
  const [tok, setTok] = useState('');
  const [dcode, setDcode] = useState('');
  const [link, setLink] = useState('');
  const [rlink, setRlink] = useState('');
  const pkpw = useRef<HTMLInputElement>(null), pkname = useRef<HTMLInputElement>(null);
  if (!data) return null;
  const { toks, pkOn, pks, adminData } = data;

  // Do it, then redraw with a note (or the error).
  const run = (fn: () => Promise<unknown>, ok = '') => fn().then(() => { setMsg(ok); reload(); }, (e) => { setMsg(prompted(e).message); reload(); });
  // Fresh proof: the typed password, else a passkey prompt.
  const withProof = (action: string, fn: (proof: unknown) => Promise<unknown>, ok: string) => run(async () => {
    const pw = pkpw.current?.value;
    let proof: unknown = { password: pw };
    if (!pw) { const { options, flow } = await api('POST', '/passkeys/proof-options', { action }); proof = { flow, response: await getPasskey(options) }; }
    await fn(proof);
  }, ok);
  const form = (fn: (v: Record<string, string>, f: HTMLFormElement) => Promise<unknown>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = e.currentTarget; fn(Object.fromEntries(new FormData(f)) as Record<string, string>, f);
  };

  return (
    <>
      <h1>Settings</h1><p className="err" id="msg">{msg}</p>
      <h2>You</h2>
      <div className="panel stack">
        <form id="th" className="row"><label>Theme <select name="theme" value={me.theme} onChange={(e) => api<Me>('PATCH', '/me', { theme: e.target.value }).then((u) => { setMe({ ...me, theme: u.theme }); applyTheme(u.theme); }, (err) => setMsg(err.message))}>
          {[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></form>
        <form id="pf" className="row" onSubmit={form(async (v) => { setMe(await api('PATCH', '/me', v)); setMsg('Saved'); }) }>
          <input name="name" aria-label="Display name" defaultValue={me.name} required /><input name="email" type="email" aria-label="Email (optional)" placeholder="Email (optional)" defaultValue={me.email || ''} /><button>Save profile</button></form>
        {me.hasPassword && <form id="pw" className="row" onSubmit={form((v, f) => run(() => api('POST', '/me/password', v), 'Password changed').then(() => f.reset()))}>
          <input name="current" type="password" placeholder="Current password" required /><input name="next" type="password" placeholder="New password" required /><button>Change password</button></form>}
        {me.oidc.configured && (me.oidc.linked
          ? <p>Signed in through {me.oidc.label} as {me.oidc.linked.email || me.oidc.linked.name || 'your provider account'}. Last sign-in {me.oidc.linked.lastLogin.slice(0, 16).replace('T', ' ')} UTC.</p>
          : <p><button onClick={() => run(async () => { location.href = (await api('POST', '/auth/oidc/link')).url; })}>Link sign-in</button> <span className="muted">Connect your {me.oidc.label} account to this Cook.</span></p>)}
        <p><button onClick={() => run(async () => { if (confirm('Sign out everywhere, including here?')) { await api('POST', '/logout-all'); setMe(null); nav('/'); } })}>Sign out everywhere</button> <span className="muted">Ends every session of yours, on every device, including this one.</span></p>
        {me.oidc.linked && <p className="muted">Your role is set by {me.oidc.label}: {me.role === 'admin' ? 'Admin' : 'Cook'}.</p>}
      </div>
      {pkOn && <>
        <h2>Passkeys</h2>
        <div className="panel stack">
          <p className="muted">Sign in with Face ID, Touch ID or a fingerprint instead of a password. Up to 20.</p>
          <ul>{pks.map((k) => <li key={k.id}>{k.name} <span className="muted">added {k.createdAt.slice(0, 10)}{k.lastUsedAt ? ' · last used ' + k.lastUsedAt.slice(0, 10) : ' · never used'}</span>{' '}
            <button className="link" onClick={() => { const name = prompt('New name', k.name); if (name) run(() => api('PATCH', `/passkeys/${k.id}`, { name })); }}>rename</button>{' '}
            <button className="link" onClick={() => confirm('Remove this passkey?') && withProof('remove', (proof) => api('POST', `/passkeys/${k.id}/remove`, { proof }), 'Passkey removed')}>remove</button></li>)}
            {!pks.length && <li className="muted">None yet.</li>}</ul>
          <p className="muted">Adding or removing a passkey, or making a device code, asks you to confirm it is you: {me.hasPassword ? 'type your password here, or leave it empty to use a passkey.' : 'you will be asked for a passkey.'}</p>
          <div className="row">{me.hasPassword && <input id="pkpw" ref={pkpw} type="password" autoComplete="current-password" aria-label="Current password" placeholder="Current password" />}
            <input id="pkname" ref={pkname} aria-label="Passkey name" placeholder="Name, e.g. Phone" />
            <button onClick={() => withProof('add', async (proof) => {
              const { options, flow } = await api('POST', '/passkeys/register-options');
              await api('POST', '/passkeys', { flow, response: await makePasskey(options), name: pkname.current?.value, proof });
            }, 'Passkey added')}>Add a passkey</button></div>
          <p><button onClick={() => withProof('device', async (proof) => { setDcode((await api('POST', '/passkeys/device-code', { proof })).code); }, '')}>Make a device code</button> <span className="muted">For a new phone: enter the code on its sign-in page. Good for 10 minutes and one passkey.</span></p>
          <p id="dcode">{dcode && <>Enter this on the new device within 10 minutes (shown once): <b>{dcode}</b></>}</p>
        </div>
      </>}
      <h2>API tokens</h2>
      <div className="panel stack">
        <p className="muted">For scripts and Claude. A token can read or change only what you tick, never admin pages, deleting recipes or Settings. The routes are listed in api/openapi.yaml.</p>
        <ul>{toks.map((t) => <li key={t.id}>{t.name} <span className="muted">{SCOPES.filter((s) => t.scopes[s] !== 'off').map((s) => s + ': ' + t.scopes[s]).join(', ')} · expires {t.expiresAt.slice(0, 10)}{t.lastUsedAt ? ' · last used ' + t.lastUsedAt.slice(0, 10) : ' · never used'}</span>{' '}
          <button className="link" onClick={() => confirm('Revoke this token? Anything using it stops working.') && run(() => api('DELETE', `/tokens/${t.id}`))}>revoke</button></li>)}
          {!toks.length && <li className="muted">None yet.</li>}</ul>
        <form id="tk" className="stack" onSubmit={form(async ({ name, days, ...scopes }) => {
          try { setTok((await api('POST', '/tokens', { name, days: Number(days), scopes })).token); reload(); } catch (e: any) { setMsg(e.message); }
        })}>
          <input name="name" placeholder="Token name" required />
          <div className="row">{SCOPES.map((s) => <label key={s}>{s} <select name={s}><option value="off">no access</option><option value="see">see</option><option value="change">change</option></select></label>)}</div>
          <label>Expires in <select name="days" defaultValue="90"><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label><button>Make token</button>
        </form>
        <p id="tok">{tok && <>Copy this token now, it is shown once: <Copy value={tok} /></>}</p>
      </div>
      {adminData && <Server me={me} data={adminData} run={run} form={form} link={link} setLink={setLink} rlink={rlink} setRlink={setRlink} setMsg={setMsg} />}
    </>
  );
}

function Server({ me, data: [cooks, cats, srv, log], run, form, link, setLink, rlink, setRlink, setMsg }: {
  me: Me; data: [Cook[], Category[], Server, Log]; run: (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
  form: (fn: (v: Record<string, string>, f: HTMLFormElement) => Promise<unknown>) => (e: React.FormEvent<HTMLFormElement>) => void;
  link: string; setLink: (s: string) => void; rlink: string; setRlink: (s: string) => void; setMsg: (s: string) => void;
}) {
  const who = (u: Cook) => <>
    {u.id !== me.id && <> <button className="link" onClick={async () => {
      try { setRlink(location.origin + (await api('POST', `/users/${u.id}/reset`)).link); } catch (e: any) { setMsg(e.message); }
    }}>reset password</button> <button className="link" onClick={() => confirm('Remove this Cook? Their recipes stay.') && run(() => api('DELETE', `/users/${u.id}`))}>remove</button></>}
  </>;
  return (
    <>
      <h2>Server</h2>
      <div className="panel"><h3>Cooks</h3>
        <ul>{cooks.map((u) => <li key={u.id}>{u.name}{' '}
          {u.removed ? <><span className="muted">(removed)</span> <button className="link" onClick={() => run(() => api('POST', `/users/${u.id}/restore`))}>restore</button></>
            : u.oidc ? <><span className="muted">{u.role === 'admin' ? 'Admin' : 'Cook'} · set by the provider</span>{who(u)}</>
            : <><select aria-label={`Role of ${u.name}`} value={u.role} onChange={(e) => run(() => api('PATCH', `/users/${u.id}`, { role: e.target.value }))}><option value="cook">Cook</option><option value="admin">Admin</option></select>{who(u)}</>}</li>)}</ul>
        <button onClick={() => run(async () => { setLink(location.origin + (await api('POST', '/invites')).link); })}>Create invite link</button>
        <p id="link">{link && <>Send this link to the new Cook (works once, for 7 days): <Copy value={link} button={false} /></>}</p>
        <p id="rlink">{rlink && <>Send this link to the Cook (works once, for 1 hour): <Copy value={rlink} /></>}</p>
        <h3>Sign-in</h3>
        <label><input type="checkbox" id="pwoff" checked={!srv.passwordLogin} onChange={(e) => run(() => api('PATCH', '/settings/server', { passwordLogin: !e.target.checked }))} /> Hide the password form on the sign-in page (Admins can still use it)</label>
        <p className="muted">OIDC: {srv.oidc.configured ? `on, button says “Sign in with ${srv.oidc.label}”` : 'not configured'}</p>
        <h3>Activity log</h3>
        {log.enabled ? <>
          <ul className="log">{log.events.map((e, i) => <li key={i}><span className="muted">{e.at.slice(0, 19).replace('T', ' ')}</span> <b>{e.kind}</b> {e.actor || ''}{e.target ? ' → ' + e.target : ''} <span className="muted">{e.ip || ''} {e.detail ? JSON.stringify(e.detail) : ''}</span></li>)}{!log.events.length && <li className="muted">Nothing yet.</li>}</ul>
          <button onClick={() => confirm('Clear the activity log? The clearing itself is recorded.') && run(() => api('DELETE', '/audit'))}>Clear the log</button></>
          : <p className="muted">The activity log is turned off (AUDIT_LOG=0).</p>}
        <h3>Categories</h3>
        <ul>{cats.map((k) => <li key={k.id}>{k.name}{' '}
          <button className="link" onClick={() => { const name = prompt('New name'); if (name) run(() => api('PATCH', `/categories/${k.id}`, { name })); }}>rename</button>{' '}
          <button className="link" onClick={() => confirm('Delete this category? Recipes in it keep no category.') && run(() => api('DELETE', `/categories/${k.id}`))}>delete</button></li>)}</ul>
        <form id="cat" className="row" onSubmit={form((v, f) => run(() => api('POST', '/categories', v)).then(() => f.reset()))}><input name="name" placeholder="New category" required /><button>Add category</button></form>
      </div>
    </>
  );
}
