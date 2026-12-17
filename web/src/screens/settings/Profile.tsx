import { api } from '../../lib/api';
import { useStore } from '../../store';
import type { Me } from '../../lib/types';
import { Page, useAct } from './common';

export function Profile() {
  const me = useStore((s) => s.me) as Me, setMe = useStore((s) => s.setMe);
  const { msg, setMsg, form } = useAct(() => {});
  return <Page title="Profile" msg={msg}>
    <form className="panel row" onSubmit={form(async (v) => { try { setMe(await api('PATCH', '/me', v)); setMsg('Saved'); } catch (e: any) { setMsg(e.message); } })}>
      <input name="name" aria-label="Display name" defaultValue={me.name} required /><input name="email" type="email" aria-label="Email (optional)" placeholder="Email (optional)" defaultValue={me.email || ''} /><button>Save profile</button></form>
  </Page>;
}
