import { create } from 'zustand';
import { api } from './lib/api';
import { applyTheme } from './lib/theme';
import type { Me } from './lib/types';

// `me` is undefined until the first answer, null when nobody is signed in.
type State = { me: Me | null | undefined; refresh: () => Promise<Me | null>; setMe: (m: Me | null) => void };
export const useStore = create<State>((set) => ({
  me: undefined,
  setMe: (me) => set({ me }),
  refresh: async () => {
    const me = await api<Me>('GET', '/me').catch(() => null);
    if (me) applyTheme(me.theme);
    set({ me });
    return me;
  },
}));
