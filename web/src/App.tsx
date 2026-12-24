import { useEffect } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useStore } from './store';
import { Shell, Waiting } from './Shell';
import { Card, Login } from './screens/Login';
import { Reset } from './screens/Reset';
import { Shared } from './screens/Shared';
import { List } from './screens/List';
import { Recipe } from './screens/Recipe';
import { Cook } from './screens/Cook';
import { Shopping } from './screens/Shopping';
import { Settings } from './screens/Settings';
import { Profile } from './screens/settings/Profile';
import { Appearance } from './screens/settings/Appearance';
import { Security } from './screens/settings/Security';
import { Tokens } from './screens/settings/Tokens';
import { Cooks } from './screens/settings/Cooks';
import { SignIn } from './screens/settings/SignIn';
import { Categories } from './screens/settings/Categories';
import { Log } from './screens/settings/Log';
import { Import } from './screens/Import';
import { Edit } from './screens/Edit';

export function App() {
  const me = useStore((s) => s.me), down = useStore((s) => s.down), refresh = useStore((s) => s.refresh);
  useEffect(() => { refresh(); }, [refresh]);
  return (
    <Routes>
      <Route path="/reset/:token" element={<Reset />} />
      <Route path="/shared/:token" element={<Shared />} />
      <Route path="*" element={down && !me ? <Card><p className="err" role="status">Can't reach the server.</p><button className="primary" onClick={refresh}>Retry</button></Card>
        : me === undefined ? <Waiting /> : me === null ? <Login /> : (
        <Shell>
          <Routes>
            <Route path="/" element={<List />} />
            <Route path="/recipe/:id" element={<Recipe />} />
            <Route path="/cook/:id" element={<Cook />} />
            <Route path="/edit/:id" element={<Edit />} />
            <Route path="/new" element={<Edit />} />
            <Route path="/import" element={<Import />} />
            <Route path="/shopping" element={<Shopping />} />
            <Route path="/settings" element={<Settings />}>
              <Route path="profile" element={<Profile />} /><Route path="appearance" element={<Appearance />} /><Route path="security" element={<Security />} /><Route path="tokens" element={<Tokens />} />
              <Route path="cooks" element={<Cooks />} /><Route path="signin" element={<SignIn />} /><Route path="categories" element={<Categories />} /><Route path="log" element={<Log />} />
            </Route>
            <Route path="*" element={<List />} />
          </Routes>
        </Shell>
      )} />
    </Routes>
  );
}
