import { useEffect } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useStore } from './store';
import { Shell } from './Shell';
import { Login } from './screens/Login';
import { Reset } from './screens/Reset';
import { List } from './screens/List';
import { Recipe } from './screens/Recipe';
import { Cook } from './screens/Cook';
import { Shopping } from './screens/Shopping';
import { Settings } from './screens/Settings';
import { Import } from './screens/Import';
import { Edit } from './screens/Edit';

export function App() {
  const me = useStore((s) => s.me), refresh = useStore((s) => s.refresh);
  useEffect(() => { refresh(); }, [refresh]);
  return (
    <Routes>
      <Route path="/reset/:token" element={<Reset />} />
      <Route path="*" element={me === undefined ? <>Loading…</> : me === null ? <Login /> : (
        <Shell>
          <Routes>
            <Route path="/" element={<List />} />
            <Route path="/recipe/:id" element={<Recipe />} />
            <Route path="/cook/:id" element={<Cook />} />
            <Route path="/edit/:id" element={<Edit />} />
            <Route path="/new" element={<Edit />} />
            <Route path="/import" element={<Import />} />
            <Route path="/shopping" element={<Shopping />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<List />} />
          </Routes>
        </Shell>
      )} />
    </Routes>
  );
}
