const app = document.getElementById('app');
const api = async (method, path, body) => {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { data });
  return data;
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function loginView(msg = '') {
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite');
  app.innerHTML = `<h1>Git Recipes</h1><p class="err">${esc(msg)}</p>
    <form id="f"><input name="name" placeholder="Name" required><input name="password" type="password" placeholder="Password" required>
    <button data-a="login">Log in</button><button data-a="signup">${invite ? 'Accept invite' : 'Sign up (first person only)'}</button></form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      await api('POST', e.submitter.dataset.a === 'login' ? '/login' : '/signup', { ...v, invite });
      location.hash = '';
      home();
    } catch (err) { loginView(err.message); }
  };
}

async function home() {
  try { await api('GET', '/me'); } catch { return loginView(); }
  app.innerHTML = '<h1>Git Recipes</h1><button id="out">Log out</button>';
  document.getElementById('out').onclick = async () => { await api('POST', '/logout'); loginView(); };
}
home();
