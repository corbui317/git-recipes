import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useLoad } from '../hooks';
import { useStore } from '../store';
import { Card } from './Login';

// Reset link: #reset=<token>. Same Tabletop card as sign-in.
export function Reset() {
  const token = useParams().token!, nav = useNavigate(), refresh = useStore((s) => s.refresh);
  const [msg, setMsg] = useState('');
  const { data: who, error } = useLoad(() => api<{ name: string }>('GET', `/reset/${encodeURIComponent(token)}`), [token]);
  if (error) return <Card><h1>Reset your password</h1><p className="err" role="status">{error}</p><p className="foot"><Link to="/">Go to sign-in</Link></p></Card>;
  if (!who) return <Card>{null}</Card>;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (v.password !== v.confirm) return setMsg('The two passwords don’t match.');
    try {
      const r = await api('POST', `/reset/${encodeURIComponent(token)}`, { password: v.password });
      if (r.signedIn) { await refresh(); nav('/', { replace: true }); } else nav('/', { replace: true, state: { msg: 'Password saved. Sign in with your provider.' } });
    } catch (err: any) { setMsg(err.message); }
  };
  return (
    <Card>
      <h1>Reset your password</h1>
      <p className="muted">Choose a new password for <b>{who.name}</b>.</p>
      <p className="err" id="msg" role="status">{msg}</p>
      <form id="f" onSubmit={submit}>
        <label>New password<input name="password" type="password" autoComplete="new-password" required /></label>
        <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required /></label>
        <button className="primary">Save password</button>
      </form>
    </Card>
  );
}
