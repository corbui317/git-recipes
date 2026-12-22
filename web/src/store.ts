import { create } from 'zustand';
import { api, ApiError } from './lib/api';
import { applyTheme } from './lib/theme';
import type { Me } from './lib/types';

// `me` is undefined until the first answer, null when nobody is signed in. `down`: the server couldn't say which.
type State = { me: Me | null | undefined; down: boolean; refresh: () => Promise<Me | null>; setMe: (m: Me | null) => void };
export const useStore = create<State>((set) => ({
  me: undefined,
  down: false,
  setMe: (me) => set({ me, down: false }),
  refresh: async () => {
    try {
      const me = await api<Me>('GET', '/me');
      applyTheme(me.theme);
      set({ me, down: false });
      return me;
    } catch (e) {
      set(e instanceof ApiError && e.status === 401 ? { me: null, down: false } : { down: true });
      return null;
    }
  },
}));
