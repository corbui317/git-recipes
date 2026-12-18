import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useStore } from '../store';
import type { Me } from '../lib/types';

const YOU = [['profile', 'Profile'], ['appearance', 'Appearance'], ['security', 'Sign-in & security'], ['tokens', 'API tokens']];
const SERVER = [['cooks', 'Cooks'], ['signin', 'Sign-in options'], ['categories', 'Categories'], ['log', 'Activity log']];

// Side menu on a computer; on a phone the menu is the list you tap into.
export function Settings() {
  const me = useStore((s) => s.me) as Me, path = useLocation().pathname.replace(/\/$/, '');
  const root = path === '/settings', admin = me.role === 'admin';
  if (root && !matchMedia('(max-width: 720px)').matches) return <Navigate to="/settings/profile" replace />;
  if (!root && !admin && SERVER.some(([p]) => path === '/settings/' + p)) return <Navigate to="/settings/profile" replace />;
  const group = (title: string, items: string[][]) => <><b>{title}</b>{items.map(([p, l]) => <NavLink key={p} to={p} className={({ isActive }) => (isActive ? 'on' : '')}>{l}</NavLink>)}</>;
  return (
    <div className={'set' + (root ? '' : ' page-open')}>
      <aside className="menu" aria-label="Settings">{root && <h1 className="mobile-title">Settings</h1>}{group('You', YOU)}{admin && group('Server', SERVER)}</aside>
      <div className="page"><NavLink to="/settings" end className="back">‹ Settings</NavLink><Outlet /></div>
    </div>
  );
}
