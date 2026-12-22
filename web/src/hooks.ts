import { useEffect, useState, type FormEvent } from 'react';
import { prompted } from './lib/passkey';
import { useStore } from './store';

// What to say when loading a page fails. A 401 here means the session is gone, so sign-in takes over.
export const loadFailed = (e: any): string => { if (e.status === 401) useStore.getState().setMe(null); return e.message; };

// Do something, show how it went, redraw. run() answers true if it worked.
export function useAct(reload: () => void = () => {}) {
  const [msg, setMsg] = useState('');
  const run = (fn: () => Promise<unknown>, ok = '') => fn().then(
    () => { setMsg(ok); reload(); return true; },
    // Reloading after a 401 would go to sign-in and lose what was typed.
    (e) => { setMsg(prompted(e).message); if (e.status !== 401) reload(); return false; });
  const form = (fn: (v: Record<string, string>, f: HTMLFormElement) => Promise<unknown>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = e.currentTarget; fn(Object.fromEntries(new FormData(f)) as Record<string, string>, f);
  };
  return { msg, setMsg, run, form };
}

// Load something when the inputs change; reload() fetches it again. The old data stays up while a reload runs.
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => { if (live) { setData(d); setError(''); } }, (e) => { if (live) setError(loadFailed(e)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}
