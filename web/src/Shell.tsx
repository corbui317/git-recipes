import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from './lib/api';
import { useStore } from './store';

export function Shell({ children }: { children: ReactNode }) {
  const path = useLocation().pathname, nav = useNavigate(), setMe = useStore((s) => s.setMe);
  const recipes = path === '/' || /^\/(recipe|cook|edit|new|import)/.test(path);
  return (
    <>
      <nav>
        <Link className="brand" to="/"><img src="/favicon.svg" alt="" />Git Recipes</Link>
        <Link to="/" className={recipes ? 'on' : ''}>Recipes</Link>
        <Link to="/shopping" className={path === '/shopping' ? 'on' : ''}>Shopping list</Link>
        <Link to="/settings" className={path.startsWith('/settings') ? 'on' : ''}>Settings</Link>
        <button className="link" onClick={async () => { await api('POST', '/logout'); setMe(null); nav('/'); }}>Log out</button>
      </nav>
      <main>{children}</main>
    </>
  );
}

export const Msg = ({ text }: { text: string }) => <div id="msg" className="err">{text}</div>;
// What a page shows until its data arrives.
export const Waiting = ({ error }: { error?: string }) =>
  error ? <p className="err" role="status">{error}</p> : <p className="muted">Loading…</p>;

export function Dialog({ children, onClose }: { children: (close: () => void) => ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // focus after opening: showModal() would otherwise take the first control, over React's autoFocus
  useEffect(() => { ref.current!.showModal(); ref.current!.querySelector<HTMLElement>('[data-focus]')?.focus(); }, []);
  return <dialog ref={ref} onClose={onClose}>{children(() => ref.current!.close())}</dialog>;
}
