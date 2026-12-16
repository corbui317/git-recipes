// the cached theme goes on before anything draws (this was an inline script, which the page's CSP no longer allows)
{ const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; }
const app = document.getElementById('app');
const api = async (method, path, body, type) => {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': type || 'application/json' }, body: type ? body : body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { data });
  return data;
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (x) => document.getElementById(x);
const nav = (h) => { location.hash = h; };
const fail = (e) => { const m = $('msg'); if (m) m.textContent = e.message; else alert(e.message); };
// Passkeys: the browser turns the server's JSON options into a prompt and back (Chrome 129+, Safari 18.4+, Firefox 119+).
const passkeysOk = () => typeof PublicKeyCredential !== 'undefined' && !!PublicKeyCredential.parseCreationOptionsFromJSON;
const makePasskey = async (o) => (await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o) })).toJSON();
const getPasskey = async (o) => (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o) })).toJSON();
const prompted = (e) => (e.name === 'NotAllowedError' ? new Error('The passkey prompt was cancelled or timed out.') : e);
const today = () => new Date().toISOString().slice(0, 10);

// One delegated click handler per screen: elements say what they do with data-act.
let acts = {};
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  Promise.resolve(acts[b.dataset.act]?.(b)).catch(fail);
});
const submit = (id, fn) => { $(id).onsubmit = (e) => { e.preventDefault(); Promise.resolve(fn(Object.fromEntries(new FormData(e.target)), e)).catch(fail); }; };

// ---- theme: the Cook's choice (light, dark or system) is saved on their account and cached here so the page never flashes ----
const applyTheme = (t) => {
  localStorage.setItem('theme', t);
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
};

let me, wake = null;
const releaseWake = () => { wake?.release?.().catch(() => {}); wake = null; };
const shell = (html, wide) => {
  const on = (h) => (location.hash.slice(1) === h ? 'on' : '');
  app.innerHTML = `<nav><a class="brand" href="#"><img src="/favicon.svg" alt="">Git Recipes</a>
    <a href="#" class="${location.hash.slice(1) === '' || /^(recipe|cook|edit|new|import)/.test(location.hash.slice(1)) ? 'on' : ''}">Recipes</a><a href="#shopping" class="${on('shopping')}">Shopping list</a>
    <a href="#settings" class="${on('settings')}">Settings</a>
    <button class="link" data-act="logout">Log out</button></nav><main>${html}</main>`;
  app.onchange = app.ondragstart = app.ondragover = app.ondrop = null;
  acts = { logout: async () => { await api('POST', '/logout'); loginView(); } };
};

async function loginView(msg = '') {
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite');
  const cfg = await api('GET', '/auth/config').catch(() => ({ password: true }));
  // With password sign-in turned off the form stays tucked behind a link (Admins, and invite sign-up, still need it).
  const err = msg || new URLSearchParams(location.hash.slice(1)).get('oidc_error') || '';
  if (location.hash.includes('oidc_error')) history.replaceState(null, '', location.pathname);
  const showForm = cfg.password || invite || location.hash.includes('password');
  const pk = cfg.passkeys && passkeysOk();
  const pwForm = invite
    ? '<button class="primary" data-a="signup">Accept invite</button><p class="foot muted">Already a Cook? <button class="link" data-a="login">Log in</button></p>'
    : cfg.firstSignup ? '<button class="primary" data-a="signup">Create the first account</button><p class="foot muted">You will be the Admin.</p>'
    : '<button class="primary" data-a="login">Log in</button><p class="foot muted">New here? Ask your Admin for an invite link.</p>';
  app.innerHTML = `<main class="login"><div class="card">
    <p class="brand"><img src="/favicon.svg" alt="">Git Recipes</p><h1>${invite ? 'You’re invited' : 'Good to see you'}</h1>
    <p class="muted">${invite ? 'Pick a name and password to join.' : cfg.firstSignup ? 'Set up your kitchen to get started.' : 'Sign in to start cooking.'}</p><p class="err" id="msg" role="status">${esc(err)}</p>
    ${cfg.oidc ? `<a class="btn primary" href="/api/auth/oidc/start">Sign in with ${esc(cfg.oidc.label)}</a>` : ''}
    ${pk ? `<button class="btn primary" data-act="${invite || cfg.firstSignup ? 'pksign' : 'pklogin'}">${invite ? 'Join with a passkey' : cfg.firstSignup ? 'Create the first account with a passkey' : 'Sign in with a passkey'}</button>` : ''}
    ${(cfg.oidc || pk) && showForm ? `<div class="or">or use your password</div>` : ''}
    ${showForm ? `<form id="f"><label>Name<input name="name" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="${invite ? 'new' : 'current'}-password" required></label>${pwForm}</form>`
      : '<p class="foot"><button class="link" data-act="pwd">Sign in with password</button></p>'}
    ${pk && !invite && !cfg.firstSignup ? `<p class="foot"><button class="link" data-act="dev">Use a device code</button></p><form id="dc" hidden><label>Device code<input name="code" autocomplete="off" placeholder="XXXX-XXXX-XXXX" required></label><label>Name this device<input name="name" placeholder="Phone" autocomplete="off"></label><button class="primary">Add a passkey</button></form>` : ''}</div></main>`;
  const say = (m) => { $('msg').textContent = m; };
  acts = {
    pwd: () => { location.hash = 'password'; loginView(); },
    pklogin: async () => {
      try {
        const { options, flow } = await api('POST', '/auth/passkey/options');
        await api('POST', '/auth/passkey/login', { flow, response: await getPasskey(options) });
        location.hash = ''; home();
      } catch (e) { say(prompted(e).message); }
    },
    pksign: async () => {
      const name = $('f')?.elements.name.value.trim();
      if (!name) return say('Pick a name first.');
      try {
        const { options, flow } = await api('POST', '/auth/passkey/signup-options', { name, invite });
        await api('POST', '/auth/passkey/signup', { flow, response: await makePasskey(options), passkeyName: 'This device' });
        location.hash = ''; home();
      } catch (e) { say(prompted(e).message); }
    },
    dev: () => { $('dc').hidden = false; $('dc').elements.code.focus(); },
  };
  if ($('dc')) $('dc').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      const { options, flow } = await api('POST', '/auth/device-code/options', { code: v.code });
      await api('POST', '/auth/device-code/redeem', { flow, response: await makePasskey(options), name: v.name });
      say('Passkey added. Now use "Sign in with a passkey".'); e.target.hidden = true;
    } catch (err) { say(prompted(err).message); }
  };
  if (!showForm) return;
  $('f').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('POST', e.submitter.dataset.a === 'login' ? '/login' : '/signup', { ...Object.fromEntries(new FormData(e.target)), invite });
      location.hash = '';
      home();
    } catch (err) { loginView(err.message); }
  };
}

// Reset link: #reset=<token>. Same Tabletop card as sign-in.
async function resetView(msg = '') {
  const token = location.hash.slice('#reset='.length);
  const card = (inner) => { app.innerHTML = `<main class="login"><div class="card"><p class="brand"><img src="/favicon.svg" alt="">Git Recipes</p>${inner}</div></main>`; };
  let who;
  try { who = await api('GET', `/reset/${encodeURIComponent(token)}`); } catch (e) {
    return card(`<h1>Reset your password</h1><p class="err" role="status">${esc(e.message)}</p><p class="foot"><a href="#">Go to sign-in</a></p>`);
  }
  card(`<h1>Reset your password</h1><p class="muted">Choose a new password for <b>${esc(who.name)}</b>.</p><p class="err" id="msg" role="status">${esc(msg)}</p>
    <form id="f"><label>New password<input name="password" type="password" autocomplete="new-password" required></label>
    <label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required></label><button class="primary">Save password</button></form>`);
  $('f').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    if (v.password !== v.confirm) return resetView('The two passwords don’t match.');
    try {
      const r = await api('POST', `/reset/${encodeURIComponent(token)}`, { password: v.password });
      history.replaceState(null, '', location.pathname); // no hashchange, so home() can't race the note below
      if (r.signedIn) home();
      else loginView('Password saved. Sign in with your provider.');
    } catch (err) { resetView(err.message); }
  };
}

const amount = (i) => (i.qty != null ? `${i.qty}${i.unit ? ' ' + i.unit : ''}` : i.text || '');
const mins = (c) => `Prep ${c.prepMinutes ?? '–'} min · Cook ${c.cookMinutes ?? '–'} min · Serves ${c.servings}`;
const ingredientsHtml = (c) => `<ul>${c.ingredients.map((i) => `<li><span class="amt">${esc(amount(i))}</span> ${esc(i.item)}</li>`).join('')}</ul>`;
const stepsHtml = (c) => `<ol class="steps">${c.steps.map((s) => `<li>${esc(s.text)}</li>`).join('')}</ol>`;
const pageHtml = (c) => `<p class="muted">${mins(c)}</p><div class="cols"><div><h2>Ingredients</h2>${ingredientsHtml(c)}</div><div><h2>Steps</h2>${stepsHtml(c)}</div></div>${c.notes ? `<p><b>Notes.</b> ${esc(c.notes)}</p>` : ''}`;
const coverUrl = (id, at) => `/api/recipes/${id}/cover?v=${at}`;

async function home() {
  releaseWake();
  if (location.hash.startsWith('#reset=')) return resetView();
  try { me = await api('GET', '/me'); } catch { return loginView(); }
  applyTheme(me.theme);
  const h = location.hash.slice(1), [path, qs] = h.split('?'), q = new URLSearchParams(qs || '');
  if (path.startsWith('recipe/')) return recipeView(path.split('/')[1], q);
  if (path.startsWith('cook/')) return cookView(path.split('/')[1], q);
  if (path.startsWith('edit/')) return editView(path.split('/')[1], q);
  if (path === 'new') return editView(null);
  if (path === 'import') return importView();
  if (path === 'shopping') return shoppingView();
  if (path === 'settings') return settingsView();
  return listView();
}
window.onhashchange = home;

// ---- home: card grid ----
async function listView() {
  const [all, cats] = await Promise.all([api('GET', '/recipes'), api('GET', '/categories')]);
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort();
  shell(`<h1>Recipes</h1><form id="s" class="row"><input name="q" type="search" placeholder="Search titles, ingredients, tags, and meals" style="flex:1 1 14rem">
    <select name="category"><option value="">Any category</option>${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
    <select name="tag"><option value="">Any tag</option>${tags.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
    <label><input type="checkbox" name="favourites" value="1"> ★ Favourites</label></form>
    <div class="row"><button class="primary" data-act="new">New recipe</button><button data-act="import">Import from a link</button></div>
    <div class="grid" id="grid"></div>`);
  acts.new = () => nav('new');
  acts.import = () => nav('import');
  const draw = (list) => {
    $('grid').innerHTML = list.map((r) => `<a class="card" href="#recipe/${r.id}">
      ${r.coverAt ? `<img class="pic" loading="lazy" alt="" src="${coverUrl(r.id, r.coverAt)}">` : `<div class="tile">${esc(r.title)}</div>`}
      <button class="star" data-act="fav" data-id="${r.id}" data-on="${r.favourite ? 1 : ''}" aria-label="Favourite">${r.favourite ? '★' : '☆'}</button>
      <div class="body"><h3>${esc(r.title)}</h3><div class="muted">${[r.categoryName, r.totalMinutes != null ? r.totalMinutes + ' min' : '', 'by ' + r.ownerName].filter(Boolean).map(esc).join(' · ')}</div>
      <div>${r.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div></div></a>`).join('') || '<p class="muted">No recipes here yet.</p>';
  };
  draw(all);
  acts.fav = async (b) => {
    await api(b.dataset.on ? 'DELETE' : 'PUT', `/recipes/${b.dataset.id}/favourite`);
    b.dataset.on = b.dataset.on ? '' : 1; b.textContent = b.dataset.on ? '★' : '☆';
  };
  let timer;
  $('s').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => draw(await api('GET', '/recipes?' + new URLSearchParams([...new FormData($('s'))].filter(([, v]) => v)))), 200);
  };
  $('s').onsubmit = (e) => e.preventDefault();
}

// ---- the Recipe page: the recipe first, tabs for the git part ----
async function recipeView(id, q) {
  const qs = new URLSearchParams([...q].filter(([k]) => k === 'branch' || k === 'servings'));
  const r = await api('GET', `/recipes/${id}?${qs}`);
  const c = r.content, f = r.fork, merged = r.branches.find((b) => b.id === r.branch)?.merged;
  const tabs = [['history', 'History'], ['compare', 'Compare'], ['branches', 'Branches'], ['log', 'Cook log'], ...(r.canEdit ? [['settings', 'Settings']] : [])];
  const tab = tabs.some(([k]) => k === q.get('tab')) ? q.get('tab') : 'history';
  const link = (extra = {}) => `recipe/${id}?` + new URLSearchParams([...qs, ...Object.entries(extra)]);
  shell(`<p class="noprint"><a href="#">← All recipes</a></p>
    <div class="top ${r.coverAt ? 'has-cover' : ''}">${r.coverAt ? `<img class="hero" alt="" src="${coverUrl(id, r.coverAt)}">` : ''}
    <div><h1>${esc(c.title)}</h1>
    <p class="muted">by ${esc(r.ownerName)}${r.category ? ' · ' + esc(r.category.name) : ''} ${r.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}
    ${f ? (f.originalDeleted ? '<br>original deleted' : `<br>forked from <a href="#recipe/${f.originalId}">${esc(f.originalTitle)}</a>, version ${f.versionN}${f.newVersions ? ` · Original has ${f.newVersions} new version${f.newVersions > 1 ? 's' : ''}` : ''}`) : ''}
    ${r.source ? `<br>Source: <a href="${esc(r.source)}" rel="noreferrer noopener">${esc(r.source)}</a>` : ''}</p>
    <div class="row noprint"><label>Servings <input id="sv" type="number" min="1" value="${c.servings}" style="width:5rem"></label>
      <button class="primary" data-act="cook">Cook mode</button><button data-act="fav" aria-label="Favourite">${r.favourite ? '★ Favourite' : '☆ Favourite'}</button>
      <button data-act="shop">Add to shopping list</button><button data-act="print">Print</button>
      ${r.canEdit && !merged ? '<button data-act="edit">Edit</button>' : ''}<button data-act="fork">Fork</button><a href="/api/recipes/${id}/export">Export</a></div></div></div>
    <div id="msg" class="err noprint"></div>${pageHtml(c)}
    <div class="tabs noprint">${tabs.map(([k, t]) => `<a class="${k === tab ? 'on' : ''}" href="#${link({ tab: k })}">${t}</a>`).join('')}</div>
    <div class="panel" id="panel"></div>`);
  const lineQs = (b) => (b ? `?branch=${b}` : '');
  Object.assign(acts, {
    cook: () => nav(`cook/${id}?` + new URLSearchParams([...qs, ['servings', $('sv').value]])),
    fav: async () => { await api(r.favourite ? 'DELETE' : 'PUT', `/recipes/${id}/favourite`); home(); },
    shop: async () => { await api('POST', '/shopping/recipes', { recipeId: Number(id), servings: Number($('sv').value), branchId: r.branch }); $('msg').textContent = ''; alert('Added to your shopping list'); },
    print: () => window.print(),
    edit: () => editView(id, q, r),
    fork: async () => nav(`recipe/${(await api('POST', `/recipes/${id}/fork`)).id}`),
  });
  $('sv').onchange = () => nav(link({ servings: $('sv').value }));
  const panel = $('panel');
  if (tab === 'history') await historyTab(panel, r, id, link, acts);
  if (tab === 'compare') await compareTab(panel, r, id);
  if (tab === 'branches') branchesTab(panel, r, id, link, merged, f);
  if (tab === 'log') await logTab(panel, id);
  if (tab === 'settings') await settingsTab(panel, r, id);
}

async function historyTab(panel, r, id) {
  const hist = await api('GET', `/recipes/${id}/versions${r.branch ? '?branch=' + r.branch : ''}`);
  panel.innerHTML = `<h2>History</h2><ul>${hist.map((v) => `<li>#${v.n} ${esc(v.note)} · ${esc(v.authorName)} · ${v.createdAt.slice(0, 10)}
    <button class="link" data-act="open" data-v="${v.id}">open</button> <button class="link" data-act="cmp" data-v="${v.id}">compare to latest</button>
    ${r.canEdit ? `<button class="link" data-act="restore" data-v="${v.id}">restore</button>` : ''}</li>`).join('')}</ul><div id="out"></div>`;
  Object.assign(acts, {
    open: async (b) => { const v = await api('GET', `/recipes/${id}/versions/${b.dataset.v}`); $('out').innerHTML = `<h2>Version ${v.n} (read-only)</h2>${pageHtml(v.content)}`; },
    cmp: async (b) => { const d = await api('GET', `/recipes/${id}/compare?from=${b.dataset.v}&to=${hist[0].id}`); $('out').innerHTML = '<h2>Comparison</h2>' + sideBySide(d.changes); },
    restore: async (b) => {
      const note = prompt('Change note', 'Restored an older version');
      if (note) { await api('POST', `/recipes/${id}/restore`, { versionId: Number(b.dataset.v), note, branch: r.branch || undefined }); home(); }
    },
  });
}

async function compareTab(panel, r, id) {
  const lines = await Promise.all([{ id: '', name: 'Main line' }, ...r.branches].map(async (b) => ({ b, vs: await api('GET', `/recipes/${id}/versions${b.id ? '?branch=' + b.id : ''}`) })));
  const opts = lines.map(({ b, vs }) => vs.map((v) => `<option value="${v.id}">${esc(b.name)} #${v.n} ${esc(v.note)}</option>`).join('')).join('');
  panel.innerHTML = `<h2>Compare</h2><form id="cmp" class="row"><select name="from">${opts}</select><select name="to">${opts}</select><button>Compare</button></form><div id="out"></div>`;
  $('cmp').to.selectedIndex = 0; $('cmp').from.selectedIndex = Math.min(1, $('cmp').from.options.length - 1);
  submit('cmp', async (v) => { $('out').innerHTML = sideBySide((await api('GET', `/recipes/${id}/compare?from=${v.from}&to=${v.to}`)).changes); });
}

function branchesTab(panel, r, id, link, merged, f) {
  panel.innerHTML = `<h2>Branches</h2><p>Line: <select id="br"><option value="">Main line</option>${r.branches.map((b) => `<option value="${b.id}" ${b.id === r.branch ? 'selected' : ''}>${esc(b.name)}${b.merged ? ' (merged)' : ''}</option>`).join('')}</select></p>
    ${r.canEdit && !merged ? `<div class="row"><button data-act="nb">Start branch</button>
      ${r.branch ? '<button data-act="merge">Merge branch</button><button data-act="drop">Throw away branch</button>' : ''}
      ${f && !f.originalDeleted && f.newVersions ? '<button data-act="pull">Pull from Original</button>' : ''}</div>` : ''}<div id="out"></div>`;
  $('br').onchange = () => nav(`recipe/${id}?` + new URLSearchParams({ ...($('br').value ? { branch: $('br').value } : {}), tab: 'branches' }));
  const resolve = async (url) => {
    const m = await api('GET', url), choices = {};
    $('out').innerHTML = `<h2>Incoming changes</h2>${sideBySide(m.changes, true)}<input id="note" placeholder="Change note"><button class="primary" data-act="go">Save</button>`;
    acts.go = async () => {
      for (const sel of document.querySelectorAll('[data-key]')) choices[sel.dataset.key] = sel.value;
      await api('POST', url, { note: $('note').value, choices }); nav(`recipe/${id}`); home();
    };
  };
  Object.assign(acts, {
    nb: async () => { const name = prompt('Branch name'); if (name) nav(`recipe/${id}?branch=${(await api('POST', `/recipes/${id}/branches`, { name })).id}&tab=branches`); },
    drop: async () => { await api('DELETE', `/recipes/${id}/branches/${r.branch}`); nav(`recipe/${id}`); },
    merge: () => resolve(`/recipes/${id}/branches/${r.branch}/merge`),
    pull: () => resolve(`/recipes/${id}/pull`),
  });
}

async function logTab(panel, id) {
  const log = await api('GET', `/recipes/${id}/cooklog`);
  panel.innerHTML = `<h2>Cook log</h2><ul>${log.map((e) => `<li><b>${esc(e.date)}</b> · ${esc(e.cookName)} · version ${e.versionN}${e.branchName ? ' on ' + esc(e.branchName) : ''}<br>${esc(e.note)}
    ${e.canEdit ? `<button class="link" data-act="editLog" data-id="${e.id}" data-note="${esc(e.note)}">edit</button>` : ''}
    ${e.canDelete ? `<button class="link" data-act="delLog" data-id="${e.id}">delete</button>` : ''}</li>`).join('') || '<li class="muted">Nobody has logged cooking this yet.</li>'}</ul>
    <form id="lf" class="row"><input type="date" name="date" value="${today()}"><input name="note" placeholder="How did it go?" required style="flex:1 1 14rem"><button class="primary">Add entry</button></form>`;
  submit('lf', async (v) => { await api('POST', `/recipes/${id}/cooklog`, v); home(); });
  Object.assign(acts, {
    editLog: async (b) => { const note = prompt('Note', b.dataset.note); if (note) { await api('PUT', `/recipes/${id}/cooklog/${b.dataset.id}`, { note }); home(); } },
    delLog: async (b) => { if (confirm('Delete this entry?')) { await api('DELETE', `/recipes/${id}/cooklog/${b.dataset.id}`); home(); } },
  });
}

// Big photos are shrunk in the browser (about 1600 px wide) so pages stay fast and backups small.
async function shrink(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / bmp.width);
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
}

async function settingsTab(panel, r, id) {
  const [cats, cooks] = await Promise.all([api('GET', '/categories'), r.canManage ? api('GET', '/users') : []]);
  const addable = cooks.filter((u) => u.id !== r.ownerId && !r.contributors.some((k) => k.id === u.id));
  panel.innerHTML = `<h2>Cover photo</h2><div class="row">${r.coverAt ? `<img alt="" src="${coverUrl(id, r.coverAt)}" style="height:6rem;border-radius:8px">` : '<span class="muted">None yet</span>'}
    <label class="row"><span>${r.coverAt ? 'Replace' : 'Add'} photo</span><input type="file" id="photo" accept="image/*"></label>
    ${r.coverAt ? '<button data-act="rmPhoto">Remove photo</button>' : ''}</div>
    <h2>Category and tags</h2><form id="lab" class="row"><select name="cat"><option value="">No category</option>${cats.map((k) => `<option value="${k.id}" ${k.id === r.category?.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
      <input name="tags" placeholder="Tags, comma separated" value="${esc(r.tags.join(', '))}"><button>Save labels</button></form>
    ${r.canManage ? `<h2>Contributors</h2><ul>${r.contributors.map((u) => `<li>${esc(u.name)} <button class="link" data-act="unc" data-u="${u.id}">remove</button></li>`).join('') || '<li>None</li>'}</ul>
      ${addable.length ? `<form id="addc" class="row"><select name="u">${addable.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button>Add contributor</button></form>` : ''}
      <h2>Delete</h2><button data-act="del">Delete recipe</button>` : ''}`;
  $('photo').onchange = async (e) => {
    if (!e.target.files[0]) return;
    try { await api('PUT', `/recipes/${id}/cover`, await shrink(e.target.files[0]), 'image/jpeg'); home(); } catch (err) { fail(err); }
  };
  submit('lab', (v) => api('PUT', `/recipes/${id}/labels`, { categoryId: v.cat ? Number(v.cat) : null, tags: v.tags.split(',').map((t) => t.trim()).filter(Boolean) }).then(home));
  if ($('addc')) submit('addc', (v) => api('PUT', `/recipes/${id}/contributors/${v.u}`).then(home));
  Object.assign(acts, {
    rmPhoto: async () => { await api('DELETE', `/recipes/${id}/cover`); home(); },
    unc: async (b) => { await api('DELETE', `/recipes/${id}/contributors/${b.dataset.u}`); home(); },
    del: async () => { if (confirm('Delete this recipe and all its history?')) { await api('DELETE', `/recipes/${id}`); nav(''); } },
  });
}

// ---- Cook mode: a step at a time, ticks kept only while you are in it ----
async function cookView(id, q) {
  const qs = new URLSearchParams([...q].filter(([k]) => k === 'branch'));
  const first = await api('GET', `/recipes/${id}?${qs}`);
  const back = () => nav(`recipe/${id}?` + new URLSearchParams([...qs, ['servings', $('sv')?.value || first.content.servings]]));
  shell(`<h1>${esc(first.content.title)}</h1><form id="sf" class="row cook"><label>How many servings? <input name="sv" id="sv" type="number" min="1" step="any" value="${esc(q.get('servings') || first.content.servings)}"></label>
    <button class="primary">Start cooking</button></form><div id="msg" class="err"></div>`);
  acts.back = back;
  const keepAwake = async () => { try { wake = await navigator.wakeLock?.request('screen'); } catch {} };
  document.onvisibilitychange = () => { if (document.visibilityState === 'visible' && location.hash.startsWith('#cook/')) keepAwake(); };
  submit('sf', async (v) => {
    const r = await api('GET', `/recipes/${id}?${new URLSearchParams([...qs, ['servings', Number(v.sv)]])}`), c = r.content, ticked = new Set();
    let n = 0;
    keepAwake();
    const draw = () => {
      const last = n >= c.steps.length;
      shell(`<div class="cook"><div class="row"><b>${esc(c.title)}</b><span class="muted">for ${c.servings}</span><button class="link" data-act="leave" style="margin-left:auto">Leave</button></div>
        <details ${n === 0 ? 'open' : ''}><summary>Ingredients</summary>${c.ingredients.map((i) => `<label><input type="checkbox" data-tick="${esc(i.id)}" ${ticked.has(i.id) ? 'checked' : ''}> ${esc(amount(i))} ${esc(i.item)}</label>`).join('')}</details>
        ${last ? `<h2>All done!</h2><form id="lf" class="stack"><input type="date" name="date" value="${today()}"><input name="note" placeholder="Add to the Cook log: how did it go?"><button class="primary">Add to Cook log</button></form>`
          : `<p class="muted">Step ${n + 1} of ${c.steps.length}</p><div class="stepText">${esc(c.steps[n].text)}</div>`}
        <div class="row"><button data-act="prev" ${n === 0 ? 'disabled' : ''}>← Back</button><button class="primary" data-act="next">${last ? 'Finish' : n === c.steps.length - 1 ? 'Done' : 'Next →'}</button></div><div id="msg" class="err"></div></div>`);
      Object.assign(acts, {
        prev: () => { n--; draw(); }, next: () => { if (last) return leave(); n++; draw(); }, leave,
      });
      app.onchange = (e) => { const t = e.target.dataset.tick; if (t) e.target.checked ? ticked.add(t) : ticked.delete(t); };
      if (last) submit('lf', async (f) => { if (f.note.trim()) await api('POST', `/recipes/${id}/cooklog`, { ...f, versionId: r.version.id }); leave(); });
    };
    const leave = () => { releaseWake(); back(); };
    // a tick must not redraw the screen or the checklist would collapse
    draw();
  });
}

// ---- Shopping list ----
async function shoppingView() {
  const s = await api('GET', '/shopping');
  shell(`<h1>Shopping list</h1><div id="msg" class="err"></div>
    <form id="add" class="row"><input name="text" placeholder="Add an item" required style="flex:1 1 12rem"><button>Add</button></form>
    <div class="list"><ul>${s.lines.map((l) => `<li><label class="${l.ticked ? 'done' : ''}"><input type="checkbox" data-line="${l.id}" ${l.ticked ? 'checked' : ''}>
      ${l.extra ? esc(l.item) : `${esc(l.qty != null ? l.qty + (l.unit ? ' ' + l.unit : '') : l.text)} ${esc(l.item)}`}</label></li>`).join('') || '<li class="muted">Nothing on your list.</li>'}</ul></div>
    ${s.lines.some((l) => l.ticked) ? '<button data-act="clear">Clear ticked</button>' : ''}
    <h2>Recipes on your list</h2><ul>${s.recipes.map((r) => `<li><a href="#recipe/${r.recipeId}">${esc(r.title)}</a> for ${r.servings} <button class="link" data-act="rm" data-id="${r.id}">remove</button></li>`).join('') || '<li class="muted">None</li>'}</ul>`);
  submit('add', async (v) => { await api('POST', '/shopping/items', v); shoppingView(); });
  Object.assign(acts, {
    clear: async () => { await api('DELETE', '/shopping/ticked'); shoppingView(); },
    rm: async (b) => { await api('DELETE', `/shopping/recipes/${b.dataset.id}`); shoppingView(); },
  });
  app.onchange = async (e) => { if (e.target.dataset.line) { await api('PATCH', `/shopping/lines/${e.target.dataset.line}`, { ticked: e.target.checked }); shoppingView(); } };
}

// ---- Comparison ----
const show = (v) => (v == null || Array.isArray(v) ? '' : v.item !== undefined ? `${esc(amount(v))} ${esc(v.item)}` : v.text !== undefined ? esc(v.text) : esc(v));
function sideBySide(changes, pick) {
  if (!changes.length) return '<p>No changes.</p>';
  return changes.map((c) => `<div class="side"><div><del>${show(c.from)}</del></div><div><ins>${show(c.to)}</ins></div>
    <small>${c.key.endsWith('Order') ? `${c.key === 'stepOrder' ? 'steps' : 'ingredients'} reordered` : `${esc(c.key.split(':')[0])} ${c.kind}`}</small>${pick && c.conflict ? `<select data-key="${esc(c.key)}"><option value="">Conflict: choose</option><option value="ours">keep mine</option><option value="theirs">take theirs</option></select>` : ''}
    ${pick && !c.conflict ? `<select data-key="${esc(c.key)}"><option value="theirs">take</option><option value="ours">skip</option></select>` : ''}</div>`).join('');
}

const SCOPES = ['recipes', 'cooklog', 'shopping', 'favourites'];
async function settingsView(msg = '') {
  const admin = me.role === 'admin', toks = await api('GET', '/tokens'), pkOn = passkeysOk() && (await api('GET', '/auth/config')).passkeys, pks = pkOn ? await api('GET', '/passkeys') : [], [cooks, cats, srv, log] = admin ? await Promise.all([api('GET', '/users?removed=1'), api('GET', '/categories'), api('GET', '/settings/server'), api('GET', '/audit?limit=100')]) : [];
  shell(`<h1>Settings</h1><p class="err" id="msg">${esc(msg)}</p>
    <h2>You</h2><div class="panel stack">
      <form id="th" class="row"><label>Theme <select name="theme">${[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<option value="${v}" ${v === me.theme ? 'selected' : ''}>${l}</option>`).join('')}</select></label></form>
      <form id="pf" class="row"><input name="name" aria-label="Display name" value="${esc(me.name)}" required><input name="email" type="email" aria-label="Email (optional)" placeholder="Email (optional)" value="${esc(me.email || '')}"><button>Save profile</button></form>
      ${me.hasPassword ? `<form id="pw" class="row"><input name="current" type="password" placeholder="Current password" required><input name="next" type="password" placeholder="New password" required><button>Change password</button></form>` : ''}
      ${me.oidc.configured ? (me.oidc.linked ? `<p>Signed in through ${esc(me.oidc.label)} as ${esc(me.oidc.linked.email || me.oidc.linked.name || 'your provider account')}. Last sign-in ${esc(me.oidc.linked.lastLogin.slice(0, 16).replace('T', ' '))} UTC.</p>` : `<p><button data-act="link">Link sign-in</button> <span class="muted">Connect your ${esc(me.oidc.label)} account to this Cook.</span></p>`) : ''}
      <p><button data-act="all">Sign out everywhere</button> <span class="muted">Ends every session of yours, on every device, including this one.</span></p>
      ${me.oidc.linked ? `<p class="muted">Your role is set by ${esc(me.oidc.label)}: ${me.role === 'admin' ? 'Admin' : 'Cook'}.</p>` : ''}
    </div>
    ${pkOn ? `<h2>Passkeys</h2><div class="panel stack">
      <p class="muted">Sign in with Face ID, Touch ID or a fingerprint instead of a password. Up to 20.</p>
      <ul>${pks.map((k) => `<li>${esc(k.name)} <span class="muted">added ${esc(k.createdAt.slice(0, 10))}${k.lastUsedAt ? ' · last used ' + esc(k.lastUsedAt.slice(0, 10)) : ' · never used'}</span> <button class="link" data-act="pkren" data-id="${esc(k.id)}" data-name="${esc(k.name)}">rename</button> <button class="link" data-act="pkrm" data-id="${esc(k.id)}">remove</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul>
      <p class="muted">Adding or removing a passkey, or making a device code, asks you to confirm it is you: ${me.hasPassword ? 'type your password here, or leave it empty to use a passkey.' : 'you will be asked for a passkey.'}</p>
      <div class="row">${me.hasPassword ? '<input id="pkpw" type="password" autocomplete="current-password" aria-label="Current password" placeholder="Current password">' : ''}<input id="pkname" aria-label="Passkey name" placeholder="Name, e.g. Phone"><button data-act="pkadd">Add a passkey</button></div>
      <p><button data-act="pkdev">Make a device code</button> <span class="muted">For a new phone: enter the code on its sign-in page. Good for 10 minutes and one passkey.</span></p><p id="dcode"></p></div>` : ''}
    <h2>API tokens</h2><div class="panel stack">
      <p class="muted">For scripts and Claude. A token can read or change only what you tick, never admin pages, deleting recipes or Settings. The routes are listed in api/openapi.yaml.</p>
      <ul>${toks.map((t) => `<li>${esc(t.name)} <span class="muted">${SCOPES.filter((s) => t.scopes[s] !== 'off').map((s) => s + ': ' + t.scopes[s]).join(', ')} · expires ${esc(t.expiresAt.slice(0, 10))}${t.lastUsedAt ? ' · last used ' + esc(t.lastUsedAt.slice(0, 10)) : ' · never used'}</span> <button class="link" data-act="trev" data-id="${t.id}">revoke</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul>
      <form id="tk" class="stack"><input name="name" placeholder="Token name" required>
        <div class="row">${SCOPES.map((s) => `<label>${s} <select name="${s}"><option value="off">no access</option><option value="see">see</option><option value="change">change</option></select></label>`).join('')}</div>
        <label>Expires in <select name="days"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="365">1 year</option></select></label><button>Make token</button></form>
      <p id="tok"></p></div>
    ${admin ? `<h2>Server</h2><div class="panel"><h3>Cooks</h3><ul>${cooks.map((u) => `<li>${esc(u.name)} ${u.removed ? '<span class="muted">(removed)</span> <button class="link" data-act="restore" data-id="' + u.id + '">restore</button>'
        : u.oidc ? `<span class="muted">${u.role === 'admin' ? 'Admin' : 'Cook'} · set by the provider</span>${u.id !== me.id ? ` <button class="link" data-act="rst" data-id="${u.id}">reset password</button> <button class="link" data-act="rm" data-id="${u.id}">remove</button>` : ''}`
        : `<select data-role="${u.id}" aria-label="Role of ${esc(u.name)}"><option value="cook" ${u.role === 'cook' ? 'selected' : ''}>Cook</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select>${u.id !== me.id ? ` <button class="link" data-act="rst" data-id="${u.id}">reset password</button> <button class="link" data-act="rm" data-id="${u.id}">remove</button>` : ''}`}</li>`).join('')}</ul>
      <button data-act="inv">Create invite link</button><p id="link"></p><p id="rlink"></p>
      <h3>Sign-in</h3><label><input type="checkbox" id="pwoff" ${srv.passwordLogin ? '' : 'checked'}> Hide the password form on the sign-in page (Admins can still use it)</label>
      <p class="muted">OIDC: ${srv.oidc.configured ? 'on, button says “Sign in with ' + esc(srv.oidc.label) + '”' : 'not configured'}</p>
      <h3>Activity log</h3>${log.enabled ? `<ul class="log">${log.events.map((e) => `<li><span class="muted">${esc(e.at.slice(0, 19).replace('T', ' '))}</span> <b>${esc(e.kind)}</b> ${esc(e.actor || '')}${e.target ? ' → ' + esc(e.target) : ''} <span class="muted">${esc(e.ip || '')} ${e.detail ? esc(JSON.stringify(e.detail)) : ''}</span></li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul>
        <button data-act="clog">Clear the log</button>` : '<p class="muted">The activity log is turned off (AUDIT_LOG=0).</p>'}
      <h3>Categories</h3><ul>${cats.map((k) => `<li>${esc(k.name)} <button class="link" data-act="ren" data-id="${k.id}">rename</button> <button class="link" data-act="dc" data-id="${k.id}">delete</button></li>`).join('')}</ul>
      <form id="cat" class="row"><input name="name" placeholder="New category" required><button>Add category</button></form></div>` : ''}`);
  const run = (p) => p.then(() => settingsView()).catch((e) => settingsView(e.message));
  $('th').onchange = (e) => api('PATCH', '/me', { theme: e.target.value }).then((u) => { me.theme = u.theme; applyTheme(u.theme); }).catch(fail);
  submit('pf', async (v) => { me = await api('PATCH', '/me', v); settingsView('Saved'); });
  if ($('pw')) submit('pw', (v) => api('POST', '/me/password', v).then(() => settingsView('Password changed'), (e) => settingsView(e.message)));
  submit('tk', async (v) => {
    const { name, days, ...scopes } = v;
    const t = await api('POST', '/tokens', { name, days: Number(days), scopes }).catch((e) => { settingsView(e.message); return null; });
    if (t) $('tok').innerHTML = `Copy this token now, it is shown once: <input readonly value="${esc(t.token)}"> <button data-act="cp">Copy</button>`;
  });
  Object.assign(acts, {
    // clipboard needs HTTPS; on plain HTTP just select the link so Ctrl/Cmd+C works
    cp: (b) => { const i = b.previousElementSibling; i.select(); (navigator.clipboard?.writeText(i.value) ?? Promise.reject()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Press Ctrl+C'; }); },
    trev: (b) => confirm('Revoke this token? Anything using it stops working.') && run(api('DELETE', `/tokens/${b.dataset.id}`)),
    all: async () => { if (confirm('Sign out everywhere, including here?')) { await api('POST', '/logout-all'); loginView(); } },
    link: async () => { location.href = (await api('POST', '/auth/oidc/link')).url; },
    pkadd: () => withProof('add', async (proof) => {
      const { options, flow } = await api('POST', '/passkeys/register-options');
      await api('POST', '/passkeys', { flow, response: await makePasskey(options), name: $('pkname').value, proof });
      settingsView('Passkey added');
    }),
    pkrm: (b) => confirm('Remove this passkey?') && withProof('remove', async (proof) => { await api('POST', `/passkeys/${b.dataset.id}/remove`, { proof }); settingsView('Passkey removed'); }),
    pkren: (b) => { const name = prompt('New name', b.dataset.name); if (name) return run(api('PATCH', `/passkeys/${b.dataset.id}`, { name })); },
    pkdev: () => withProof('device', async (proof) => {
      const d = await api('POST', '/passkeys/device-code', { proof });
      $('dcode').innerHTML = `Enter this on the new device within 10 minutes (shown once): <b>${esc(d.code)}</b>`;
    }),
  });
  // Fresh proof: the typed password, else a passkey prompt.
  const withProof = async (action, fn) => {
    try {
      const pw = $('pkpw')?.value;
      await fn(pw ? { password: pw } : await (async () => { const { options, flow } = await api('POST', '/passkeys/proof-options', { action }); return { flow, response: await getPasskey(options) }; })());
    } catch (e) { settingsView(prompted(e).message); }
  };
  if (!admin) return;
  app.onchange = (e) => {
    if (e.target.dataset.role) run(api('PATCH', `/users/${e.target.dataset.role}`, { role: e.target.value }));
    if (e.target.id === 'pwoff') run(api('PATCH', '/settings/server', { passwordLogin: !e.target.checked }));
  };
  Object.assign(acts, {
    restore: (b) => run(api('POST', `/users/${b.dataset.id}/restore`)),
    inv: async () => { const { link } = await api('POST', '/invites'); $('link').innerHTML = `Send this link to the new Cook (works once, for 7 days): <input readonly value="${esc(location.origin + link)}">`; },
    rst: async (b) => {
      const { link } = await api('POST', `/users/${b.dataset.id}/reset`).catch((e) => { settingsView(e.message); return {}; });
      if (link) $('rlink').innerHTML = `Send this link to the Cook (works once, for 1 hour): <input readonly value="${esc(location.origin + link)}"> <button data-act="cp">Copy</button>`;
    },
    clog: () => confirm('Clear the activity log? The clearing itself is recorded.') && run(api('DELETE', '/audit')),
    rm: (b) => confirm('Remove this Cook? Their recipes stay.') && run(api('DELETE', `/users/${b.dataset.id}`)),
    ren: (b) => { const name = prompt('New name'); if (name) return run(api('PATCH', `/categories/${b.dataset.id}`, { name })); },
    dc: (b) => confirm('Delete this category? Recipes in it keep no category.') && run(api('DELETE', `/categories/${b.dataset.id}`)),
  });
  submit('cat', (v) => run(api('POST', '/categories', v)));
}

// ---- Import from a link: the draft opens in the editor and nothing is saved until the Cook saves ----
function importView() {
  shell(`<h1>Import from a link</h1><form id="f" class="stack"><input name="url" type="url" placeholder="Address of a recipe page" required><button class="primary">Import</button></form><div id="msg" class="err"></div>
    <p class="muted">Works on pages that carry their recipe data for search engines. You can fix anything before it's saved.</p>`);
  submit('f', async (v) => {
    $('msg').textContent = 'Reading the page…';
    const d = await api('POST', '/import', v);
    editView(null, null, null, d);
  });
}

// ---- editor: Ingredients and Steps as rows with ids that stay with the row ----
// not crypto.randomUUID: browsers only offer it on HTTPS or localhost, and the app is often served over plain http at home
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
const ingRow = (i = {}) => `<div class="ed" draggable="true" data-id="${esc(i.id || newId())}"><input class="amt" placeholder="200 or a pinch" aria-label="Amount" value="${esc(i.qty ?? i.text ?? '')}">
  <input class="unit" placeholder="unit" aria-label="Unit" value="${esc(i.unit ?? '')}"><input class="item" placeholder="item" aria-label="Item" value="${esc(i.item ?? '')}">
  <span><button type="button" data-act="up" aria-label="Move up">▲</button><button type="button" data-act="down" aria-label="Move down">▼</button><button type="button" data-act="x" aria-label="Remove">✕</button></span></div>`;
const stepRow = (s = {}) => `<div class="ed step" draggable="true" data-id="${esc(s.id || newId())}"><textarea rows="2" aria-label="Step">${esc(s.text ?? '')}</textarea>
  <span><button type="button" data-act="up" aria-label="Move up">▲</button><button type="button" data-act="down" aria-label="Move down">▼</button><button type="button" data-act="x" aria-label="Remove">✕</button></span></div>`;

async function editView(id, q, loaded, draft) {
  const r = id ? (loaded || await api('GET', `/recipes/${id}?${new URLSearchParams([...(q || [])].filter(([k]) => k === 'branch'))}`)) : null;
  const c = r?.content || draft?.content || { title: '', ingredients: [{}], steps: [{}], prepMinutes: '', cookMinutes: '', servings: 4, notes: '' };
  shell(`<h1>${r ? 'Edit' : draft ? 'Check the imported' : 'New'} recipe</h1><form id="f" class="stack">
    <input name="title" placeholder="Title" value="${esc(c.title)}" required>
    <div class="row"><input name="prep" type="number" placeholder="Prep minutes" value="${c.prepMinutes ?? ''}"><input name="cook" type="number" placeholder="Cook minutes" value="${c.cookMinutes ?? ''}">
    <label>Servings <input name="servings" type="number" min="1" value="${c.servings}"></label></div>
    <h2>Ingredients</h2><div id="ings">${c.ingredients.map(ingRow).join('')}</div><button type="button" data-act="addI">+ Ingredient</button>
    <h2>Steps</h2><div id="steps">${c.steps.map(stepRow).join('')}</div><button type="button" data-act="addS">+ Step</button>
    <textarea name="notes" placeholder="Notes">${esc(c.notes)}</textarea>
    ${r ? '<input name="note" placeholder="Change note" required>' : ''}<button class="primary">Save</button><div class="err" id="msg"></div></form>`);
  const rows = (box) => [...$(box).children];
  const move = (row, d) => { const sib = d < 0 ? row.previousElementSibling : row.nextElementSibling; if (sib) d < 0 ? sib.before(row) : sib.after(row); };
  Object.assign(acts, {
    addI: () => $('ings').insertAdjacentHTML('beforeend', ingRow()), addS: () => $('steps').insertAdjacentHTML('beforeend', stepRow()),
    up: (b) => move(b.closest('.ed'), -1), down: (b) => move(b.closest('.ed'), 1), x: (b) => b.closest('.ed').remove(),
  });
  let dragged;
  app.ondragstart = (e) => { dragged = e.target.closest?.('.ed'); };
  app.ondragover = (e) => { const t = e.target.closest?.('.ed'); if (dragged && t && t.parentNode === dragged.parentNode) e.preventDefault(); };
  app.ondrop = (e) => {
    const t = e.target.closest?.('.ed');
    if (!dragged || !t || t === dragged || t.parentNode !== dragged.parentNode) return;
    e.preventDefault();
    [...t.parentNode.children].indexOf(dragged) < [...t.parentNode.children].indexOf(t) ? t.after(dragged) : t.before(dragged);
  };
  submit('f', async (v) => {
    const content = {
      title: v.title, prepMinutes: v.prep === '' ? null : Number(v.prep), cookMinutes: v.cook === '' ? null : Number(v.cook), servings: Number(v.servings), notes: v.notes,
      ingredients: rows('ings').map((row) => {
        const [amt, unit, item] = row.querySelectorAll('input'), a = amt.value.trim();
        return { id: row.dataset.id, item: item.value.trim(), ...(/^\d+(\.\d+)?$/.test(a) ? { qty: Number(a), unit: unit.value.trim() || null } : a ? { text: a } : {}) };
      }).filter((i) => i.item),
      steps: rows('steps').map((row) => ({ id: row.dataset.id, text: row.querySelector('textarea').value.trim() })).filter((s) => s.text),
    };
    const nid = r ? r.id : (await api('POST', '/recipes', { ...content, ...(draft ? { source: draft.source, imageUrl: draft.imageUrl } : {}) })).id;
    if (r) await api('PUT', `/recipes/${nid}`, { content, note: v.note, branch: r.branch || undefined });
    // The server keeps the imported photo as fetched; shrink it here like any other Cover photo (ADR 0004).
    if (!r && draft?.imageUrl) {
      // shortcut: if this fails (tab closed, odd image) the photo stays as fetched, up to 5 MB; shrink on the server if that ever matters.
      try { const got = await fetch(`/api/recipes/${nid}/cover`); if (got.ok) await api('PUT', `/recipes/${nid}/cover`, await shrink(await got.blob()), 'image/jpeg'); } catch {}
    }
    nav(`recipe/${nid}${r?.branch ? '?branch=' + r.branch : ''}`);
    home();
  });
}
home();
