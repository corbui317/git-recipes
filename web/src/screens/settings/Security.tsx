import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { getPasskey, makePasskey, passkeysOk, prompted } from '../../lib/passkey';
import { useAct, useLoad } from '../../hooks';
import { Waiting } from '../../Shell';
import { useStore } from '../../store';
import type { AuthConfig, Me } from '../../lib/types';
import { Page } from './common';

type Passkey = { id: string; name: string; createdAt: string; lastUsedAt?: string };
const load = async () => {
  const cfg = await api<AuthConfig>('GET', '/auth/config'), on = passkeysOk() && !!cfg.passkeys;
  return { on, pks: on ? await api<Passkey[]>('GET', '/passkeys') : [] };
};
// An action waiting for "confirm it's you".
type Pending = { label: string; go: (proof: unknown) => Promise<unknown>; ok: string };

export function Security() {
  const me = useStore((s) => s.me) as Me, setMe = useStore((s) => s.setMe), nav = useNavigate();
  const { data, error, reload } = useLoad(load, []);
  const { msg, run, form } = useAct(reload);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dcode, setDcode] = useState('');
  const pw = useRef<HTMLInputElement>(null), name = useRef<HTMLInputElement>(null);
  if (!data) return <Waiting error={error} />;
  const { on, pks } = data;

  // Proof: the typed password, else a passkey prompt.
  const confirmWith = (p: Pending, usePasskey: boolean) => run(async () => {
    let proof: unknown;
    if (!usePasskey && pw.current?.value) proof = { password: pw.current.value };
    else { const { options, flow } = await api('POST', '/passkeys/proof-options', { action: p.label }); proof = { flow, response: await getPasskey(options) }; }
    await p.go(proof); setPending(null);
  }, p.ok);
  // Ask for proof only now; a Cook without a password goes straight to the passkey prompt.
  const start = (p: Pending) => { setDcode(''); me.hasPassword ? setPending(p) : confirmWith(p, true); };

  return <Page title="Sign-in & security" msg={msg || error}>
    {me.hasPassword && <form className="panel stack" onSubmit={form((v, f) => run(() => api('POST', '/me/password', v), 'Password changed').then((ok) => { if (ok) f.reset(); }))}>
      <h3>Password</h3><div className="row"><input name="current" type="password" autoComplete="current-password" placeholder="Current password" required /><input name="next" type="password" autoComplete="new-password" placeholder="New password" required /><button>Change password</button></div></form>}
    {on && <div className="panel stack">
      <h3>Passkeys</h3>
      <p className="muted">Sign in with Face ID, Touch ID or a fingerprint instead of a password. Up to 20.</p>
      {pks.map((k) => <div className="item" key={k.id}><div className="grow"><div className="name">{k.name}</div>
        <span className="muted">Added {k.createdAt.slice(0, 10)} · {k.lastUsedAt ? 'last used ' + k.lastUsedAt.slice(0, 10) : 'never used'}</span></div>
        <button className="link" onClick={() => { const n = prompt('New name', k.name); if (n) run(() => api('PATCH', `/passkeys/${k.id}`, { name: n })); }}>Rename</button>
        <button className="link" onClick={() => confirm('Remove this passkey?') && start({ label: 'remove', go: (proof) => api('POST', `/passkeys/${k.id}/remove`, { proof }), ok: 'Passkey removed' })}>Remove</button></div>)}
      {!pks.length && <p className="muted">None yet.</p>}
      <div className="row"><input ref={name} aria-label="Passkey name" placeholder="Name, e.g. Phone" />
        <button onClick={() => start({ label: 'add', ok: 'Passkey added', go: async (proof) => {
          const { options, flow } = await api('POST', '/passkeys/register-options');
          await api('POST', '/passkeys', { flow, response: await makePasskey(options), name: name.current?.value, proof });
        } })}>Add a passkey</button>
        <button onClick={() => start({ label: 'device', ok: '', go: async (proof) => { setDcode((await api('POST', '/passkeys/device-code', { proof })).code); } })}>Make a code for a new phone</button></div>
      <p className="muted">Enter the code on the new phone's sign-in page. It lasts 10 minutes and works for one passkey.</p>
      {pending && <form className="row" onSubmit={(e) => { e.preventDefault(); confirmWith(pending, false); }}>
        <input ref={pw} type="password" autoComplete="current-password" aria-label="Current password" placeholder="Confirm it's you: password" autoFocus />
        <button className="primary">Confirm</button><button type="button" onClick={() => confirmWith(pending, true)}>Use a passkey</button>
        <button type="button" className="link" onClick={() => setPending(null)}>Cancel</button></form>}
      {dcode && <div><p>Enter this on the new device within 10 minutes (shown once):</p><div className="copy"><code>{dcode}</code></div></div>}
    </div>}
    {me.oidc.configured && <div className="panel"><h3>Single sign-on</h3>{me.oidc.linked
      ? <p>Signed in through {me.oidc.label} as {me.oidc.linked.email || me.oidc.linked.name || 'your provider account'}. Last sign-in {me.oidc.linked.lastLogin.slice(0, 16).replace('T', ' ')} UTC.</p>
      : <p><button onClick={() => run(async () => { location.href = (await api('POST', '/auth/oidc/link')).url; })}>Link sign-in</button> <span className="muted">Connect your {me.oidc.label} account to this Cook.</span></p>}
      {me.oidc.linked && <p className="muted">Your role is set by {me.oidc.label}: {me.role === 'admin' ? 'Admin' : 'Cook'}.</p>}</div>}
    <div className="panel"><h3>Sign out everywhere</h3>
      <p><button onClick={() => run(async () => { if (confirm('Sign out everywhere, including here?')) { await api('POST', '/logout-all'); setMe(null); nav('/'); } })}>Sign out everywhere</button> <span className="muted">Ends every session of yours, on every device, including this one.</span></p></div>
  </Page>;
}
