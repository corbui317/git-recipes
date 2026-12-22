import { api } from '../../lib/api';
import { useAct, useLoad } from '../../hooks';
import { Waiting } from '../../Shell';
import { Page } from './common';

type Server = { passwordLogin: boolean; oidc: { configured: boolean; label?: string } };

export function SignIn() {
  const { data: srv, error, reload } = useLoad(() => api<Server>('GET', '/settings/server'), []);
  const { msg, run } = useAct(reload);
  if (!srv) return <Waiting error={error} />;
  return <Page title="Sign-in options" msg={msg || error}>
    <div className="panel">
      <label><input type="checkbox" checked={!srv.passwordLogin} onChange={(e) => run(() => api('PATCH', '/settings/server', { passwordLogin: !e.target.checked }))} /> Hide the password form on the sign-in page (Admins can still use it)</label>
      <p className="muted">Single sign-on: {srv.oidc.configured ? `on, button says “Sign in with ${srv.oidc.label}”` : 'not configured'}</p>
    </div>
  </Page>;
}
