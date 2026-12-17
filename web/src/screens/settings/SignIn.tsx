import { api } from '../../lib/api';
import { useLoad } from '../../hooks';
import { Page, useAct } from './common';

type Server = { passwordLogin: boolean; oidc: { configured: boolean; label?: string } };

export function SignIn() {
  const { data: srv, reload } = useLoad(() => api<Server>('GET', '/settings/server'), []);
  const { msg, run } = useAct(reload);
  if (!srv) return null;
  return <Page title="Sign-in options" msg={msg}>
    <div className="panel">
      <label><input type="checkbox" checked={!srv.passwordLogin} onChange={(e) => run(() => api('PATCH', '/settings/server', { passwordLogin: !e.target.checked }))} /> Hide the password form on the sign-in page (Admins can still use it)</label>
      <p className="muted">Single sign-on: {srv.oidc.configured ? `on, button says “Sign in with ${srv.oidc.label}”` : 'not configured'}</p>
    </div>
  </Page>;
}
