import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, oidcStartUrl } from '../lib/api';
import { getPasskey, makePasskey, passkeysOk, prompted } from '../lib/passkey';
import { useLoad } from '../hooks';
import { useStore } from '../store';
import type { AuthConfig } from '../lib/types';

export const Card = ({ children }: { children: React.ReactNode }) => (
  <main className="login"><div className="card"><p className="brand"><img src="/favicon.svg" alt="" />Git Recipes</p>{children}</div></main>
);

export function Login() {
  const [q, setQ] = useSearchParams(), nav = useNavigate(), refresh = useStore((s) => s.refresh);
  const invite = q.get('invite') ?? undefined;
  const [msg, setMsg] = useState<string>((useLocation().state as any)?.msg || q.get('oidc_error') || '');
  const [name, setName] = useState('');
  const [showDev, setShowDev] = useState(false);
  const [forcePw, setForcePw] = useState(q.has('password'));
  const { data: cfg } = useLoad(() => api<AuthConfig>('GET', '/auth/config').catch(() => ({ password: true }) as AuthConfig), []);
  if (!cfg) return <Card>{null}</Card>;

  // With password sign-in turned off the form stays tucked behind a link (Admins, and invite sign-up, still need it).
  const showForm = cfg.password || invite || forcePw;
  const pk = cfg.passkeys && passkeysOk();
  const done = async () => { await refresh(); nav('/', { replace: true }); };
  const pwSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const a = ((e.nativeEvent as SubmitEvent).submitter as HTMLElement).dataset.a;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    try { await api('POST', a === 'login' ? '/login' : '/signup', { ...v, invite }); await done(); } catch (err: any) { setMsg(err.message); }
  };
  const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e: any) { setMsg(prompted(e).message); } };
  const pklogin = () => run(async () => {
    const { options, flow } = await api('POST', '/auth/passkey/options');
    await api('POST', '/auth/passkey/login', { flow, response: await getPasskey(options) });
    await done();
  });
  const pksign = () => run(async () => {
    if (!name.trim()) return setMsg('Pick a name first.');
    const { options, flow } = await api('POST', '/auth/passkey/signup-options', { name: name.trim(), invite });
    await api('POST', '/auth/passkey/signup', { flow, response: await makePasskey(options), passkeyName: 'This device' });
    await done();
  });
  const redeem = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget, v = Object.fromEntries(new FormData(f)) as Record<string, string>;
    return run(async () => {
      const { options, flow } = await api('POST', '/auth/device-code/options', { code: v.code });
      await api('POST', '/auth/device-code/redeem', { flow, response: await makePasskey(options), name: v.name });
      setMsg('Passkey added. Now use "Sign in with a passkey".'); setShowDev(false);
    });
  };
  const joining = invite || cfg.firstSignup;

  return (
    <Card>
      <h1>{invite ? 'You’re invited' : 'Good to see you'}</h1>
      <p className="muted">{invite ? 'Pick a name and password to join.' : cfg.firstSignup ? 'Set up your kitchen to get started.' : 'Sign in to start cooking.'}</p>
      <p className="err" id="msg" role="status">{msg}</p>
      {cfg.oidc && <a className="btn primary" href={oidcStartUrl}>Sign in with {cfg.oidc.label}</a>}
      {pk && <button className="btn primary" onClick={joining ? pksign : pklogin}>{invite ? 'Join with a passkey' : cfg.firstSignup ? 'Create the first account with a passkey' : 'Sign in with a passkey'}</button>}
      {(cfg.oidc || pk) && showForm && <div className="or">or use your password</div>}
      {showForm ? (
        <form id="f" onSubmit={pwSubmit}>
          <label>Name<input name="name" autoComplete="username" required value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Password<input name="password" type="password" autoComplete={`${invite ? 'new' : 'current'}-password`} required /></label>
          {invite ? <><button className="primary" data-a="signup">Accept invite</button><p className="foot muted">Already a Cook? <button className="link" data-a="login">Log in</button></p></>
            : cfg.firstSignup ? <><button className="primary" data-a="signup">Create the first account</button><p className="foot muted">You will be the Admin.</p></>
            : <><button className="primary" data-a="login">Log in</button><p className="foot muted">New here? Ask your Admin for an invite link.</p></>}
        </form>
      ) : <p className="foot"><button className="link" onClick={() => { setForcePw(true); setQ({ password: '' }); }}>Sign in with password</button></p>}
      {pk && !joining && <>
        <p className="foot"><button className="link" onClick={() => setShowDev(true)}>Use a device code</button></p>
        <form hidden={!showDev} onSubmit={redeem}>
          <label>Device code<input name="code" autoComplete="off" placeholder="XXXX-XXXX-XXXX" required /></label>
          <label>Name this device<input name="name" placeholder="Phone" autoComplete="off" /></label>
          <button className="primary">Add a passkey</button>
        </form>
      </>}
    </Card>
  );
}
