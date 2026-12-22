import { useAct } from '../../hooks';
import { api } from '../../lib/api';
import { applyTheme } from '../../lib/theme';
import { useStore } from '../../store';
import type { Me } from '../../lib/types';
import { Page } from './common';

export function Appearance() {
  const me = useStore((s) => s.me) as Me, setMe = useStore((s) => s.setMe);
  const { msg, run } = useAct();
  return <Page title="Appearance" msg={msg}>
    <div className="panel theme" role="radiogroup" aria-label="Theme">
      {[['light', 'Light'], ['dark', 'Dark'], ['system', 'Match device']].map(([v, l]) =>
        <label key={v}><input type="radio" name="theme" value={v} checked={me.theme === v}
          onChange={() => { setMe({ ...me, theme: v as Me['theme'] }); applyTheme(v); run(() => api('PATCH', '/me', { theme: v }).catch((err) => { setMe(me); applyTheme(me.theme); throw err; })); }} /> {l}</label>)}
    </div>
  </Page>;
}
