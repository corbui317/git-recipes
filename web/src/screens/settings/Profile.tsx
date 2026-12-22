import { api } from '../../lib/api';
import { useAct } from '../../hooks';
import { useStore } from '../../store';
import type { Me } from '../../lib/types';
import { Page } from './common';

export function Profile() {
  const me = useStore((s) => s.me) as Me, setMe = useStore((s) => s.setMe);
  const { msg, run, form } = useAct();
  return <Page title="Profile" msg={msg}>
    <form className="panel row" onSubmit={form((v) => run(async () => setMe(await api('PATCH', '/me', v)), 'Saved'))}>
      <input name="name" aria-label="Display name" defaultValue={me.name} required /><input name="email" type="email" aria-label="Email (optional)" placeholder="Email (optional)" defaultValue={me.email || ''} /><button>Save profile</button></form>
  </Page>;
}
