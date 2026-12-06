import { keepIds } from './ids.js';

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

const amount = (i) => (i.qty != null ? `${i.qty}${i.unit ? ' ' + i.unit : ''}` : i.text || '');
const ingLine = (i) => `${amount(i)} | ${i.item}`;
const parseIng = (line) => {
  const [a, ...rest] = line.split('|');
  const item = rest.join('|').trim(), amt = a.trim();
  const m = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(amt);
  return { item, ...(m ? { qty: Number(m[1]), unit: m[2] || null } : { text: amt || null }) };
};
const lines = (txt) => txt.split('\n').map((l) => l.trim()).filter(Boolean);
const contentHtml = (c) => `<p>Prep ${c.prepMinutes ?? '–'} min · Cook ${c.cookMinutes ?? '–'} min · Serves ${c.servings}</p>
  <ul>${c.ingredients.map((i) => `<li>${esc(amount(i))} ${esc(i.item)}</li>`).join('')}</ul>
  <ol>${c.steps.map((s) => `<li>${esc(s.text)}</li>`).join('')}</ol><p>${esc(c.notes)}</p>`;
const nav = (h) => { location.hash = h; };

let me;
async function home() {
  try { me = await api('GET', '/me'); } catch { return loginView(); }
  const h = location.hash.slice(1);
  if (h.startsWith('recipe/')) return recipeView(h.split('/')[1].split('?')[0], new URLSearchParams(h.split('?')[1] || ''));
  if (h === 'new') return editView(null);
  if (h === 'admin' && me.role === 'admin') return adminView();
  return listView();
}
window.onhashchange = home;

async function listView(qs = '') {
  const [list, cats] = await Promise.all([api('GET', '/recipes' + qs), api('GET', '/categories')]);
  app.innerHTML = `<h1>Git Recipes</h1><form id="s"><input name="q" placeholder="Title"><input name="ingredient" placeholder="Ingredient">
    <input name="tag" placeholder="Tag"><select name="category"><option value="">Any category</option>${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
    <button>Search</button></form>
    <ul>${list.map((r) => `<li><a href="#recipe/${r.id}">${esc(r.title)}</a> ${r.tags.map(esc).join(', ')}</li>`).join('')}</ul>
    <button id="new">New recipe</button> ${me.role === 'admin' ? '<button id="adm">Cooks and categories</button>' : ''} <button id="out">Log out</button>`;
  document.getElementById('s').onsubmit = (e) => {
    e.preventDefault();
    listView('?' + new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v)));
  };
  document.getElementById('new').onclick = () => nav('new');
  if (me.role === 'admin') document.getElementById('adm').onclick = () => nav('admin');
  document.getElementById('out').onclick = async () => { await api('POST', '/logout'); loginView(); };
}

async function recipeView(id, q) {
  const qs = new URLSearchParams([...q].filter(([k]) => k === 'branch' || k === 'servings'));
  const r = await api('GET', `/recipes/${id}?${qs}`);
  const c = r.content, hist = await api('GET', `/recipes/${id}/versions${r.branch ? '?branch=' + r.branch : ''}`);
  const f = r.fork, merged = r.branches.find((b) => b.id === r.branch)?.merged;
  const [cats, cooks, allLines] = await Promise.all([api('GET', '/categories'), r.canManage ? api('GET', '/users') : [],
    Promise.all([{ id: '', name: 'Main line' }, ...r.branches].map(async (b) => ({ b, vs: await api('GET', `/recipes/${id}/versions${b.id ? '?branch=' + b.id : ''}`) })))]);
  const addable = cooks.filter((u) => u.id !== r.ownerId && !r.contributors.some((k) => k.id === u.id));
  const vOpts = allLines.map(({ b, vs }) => vs.map((v) => `<option value="${v.id}">${esc(b.name)} #${v.n} ${esc(v.note)}</option>`).join('')).join('');
  app.innerHTML = `<p><a href="#">All recipes</a></p><h1>${esc(c.title)}</h1>
    <p>by ${esc(r.ownerName)} ${r.category ? '· ' + esc(r.category.name) : ''} ${r.tags.map(esc).join(', ')}
    ${f ? (f.originalDeleted ? '<br>original deleted' : `<br>forked from <a href="#recipe/${f.originalId}">${esc(f.originalTitle)}</a>, version ${f.versionN}${f.newVersions ? ` · Original has ${f.newVersions} new version${f.newVersions > 1 ? 's' : ''}` : ''}`) : ''}</p>
    <label>Servings <input id="sv" type="number" min="1" value="${c.servings}" style="width:5rem"></label>
    ${contentHtml(c)}
    <p>Line: <select id="br"><option value="">Main line</option>${r.branches.map((b) => `<option value="${b.id}" ${b.id === r.branch ? 'selected' : ''}>${esc(b.name)}${b.merged ? ' (merged)' : ''}</option>`).join('')}</select></p>
    <button id="fork">Fork</button> <a href="/api/recipes/${id}/export">Export</a>
    ${r.canEdit && !merged ? `<button id="edit">Edit</button> <button id="nb">Start branch</button>
      ${r.branch ? '<button id="merge">Merge branch</button> <button id="drop">Throw away branch</button>' : ''}
      ${f && !f.originalDeleted && f.newVersions ? '<button id="pull">Pull</button>' : ''}` : ''}
    ${r.canManage ? '<button id="del">Delete recipe</button>' : ''}
    <div id="msg" class="err"></div>
    ${r.canEdit ? `<h2>Category and tags</h2><form id="lab"><select name="cat"><option value="">No category</option>${cats.map((k) => `<option value="${k.id}" ${k.id === r.category?.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
      <input name="tags" placeholder="Tags, comma separated" value="${esc(r.tags.join(', '))}"><button>Save labels</button></form>` : ''}
    ${r.canManage ? `<h2>Contributors</h2><ul>${r.contributors.map((u) => `<li>${esc(u.name)} <a href="#" data-unc="${u.id}">remove</a></li>`).join('') || '<li>None</li>'}</ul>
      ${addable.length ? `<form id="addc"><select name="u">${addable.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button>Add contributor</button></form>` : ''}` : ''}
    <h2>Compare</h2><form id="cmp"><select name="from">${vOpts}</select><select name="to">${vOpts}</select><button>Compare</button></form>
    <h2>History</h2><ul>${hist.map((v) => `<li>#${v.n} ${esc(v.note)} · ${esc(v.authorName)} · ${v.createdAt.slice(0, 10)}
      <a href="#" data-open="${v.id}">open</a> <a href="#" data-cmp="${v.id}">compare to latest</a>
      ${r.canEdit ? `<a href="#" data-restore="${v.id}">restore</a>` : ''}</li>`).join('')}</ul><div id="out"></div>`;
  const $ = (x) => document.getElementById(x), on = (x, fn) => $(x) && ($(x).onclick = () => fn().catch((e) => ($('msg').textContent = e.message)));
  const line = () => (r.branch ? `?branch=${r.branch}` : '');
  $('sv').onchange = () => nav(`recipe/${id}?servings=${$('sv').value}${r.branch ? '&branch=' + r.branch : ''}`);
  $('br').onchange = () => nav(`recipe/${id}${$('br').value ? '?branch=' + $('br').value : ''}`);
  on('fork', async () => nav(`recipe/${(await api('POST', `/recipes/${id}/fork`)).id}`));
  on('edit', async () => editView(r));
  on('nb', async () => { const name = prompt('Branch name'); if (name) nav(`recipe/${id}?branch=${(await api('POST', `/recipes/${id}/branches`, { name })).id}`); });
  on('drop', async () => { await api('DELETE', `/recipes/${id}/branches/${r.branch}`); nav(`recipe/${id}`); });
  on('merge', () => resolve(`/recipes/${id}/branches/${r.branch}/merge`, `recipe/${id}`));
  on('pull', () => resolve(`/recipes/${id}/pull`, `recipe/${id}`));
  on('del', async () => { if (confirm('Delete this recipe and all its history?')) { await api('DELETE', `/recipes/${id}`); nav(''); } });
  const form = (x, fn) => $(x) && ($(x).onsubmit = (e) => { e.preventDefault(); fn(Object.fromEntries(new FormData(e.target))).then(home).catch((err) => ($('msg').textContent = err.message)); });
  form('lab', (v) => api('PUT', `/recipes/${id}/labels`, { categoryId: v.cat ? Number(v.cat) : null, tags: v.tags.split(',').map((t) => t.trim()).filter(Boolean) }));
  form('addc', (v) => api('PUT', `/recipes/${id}/contributors/${v.u}`));
  $('cmp').to.selectedIndex = 0; $('cmp').from.selectedIndex = Math.min(1, $('cmp').from.options.length - 1);
  $('cmp').onsubmit = async (e) => {
    e.preventDefault();
    const d = await api('GET', `/recipes/${id}/compare?from=${e.target.from.value}&to=${e.target.to.value}`);
    $('out').innerHTML = '<h2>Comparison</h2>' + sideBySide(d.changes);
  };
  const resolve = async (url, back) => {
    const m = await api('GET', url), choices = {};
    $('out').innerHTML = `<h2>Incoming changes</h2>` + sideBySide(m.changes, true) +
      '<input id="note" placeholder="Change note"><button id="go">Save</button>';
    $('go').onclick = async () => {
      for (const sel of document.querySelectorAll('[data-key]')) choices[sel.dataset.key] = sel.value;
      try { await api('POST', url, { note: $('note').value, choices }); nav(back); home(); } catch (e) { $('msg').textContent = e.message; }
    };
  };
  app.onclick = async (e) => {
    const t = e.target.dataset || {};
    if (!t.open && !t.cmp && !t.restore && !t.unc) return;
    e.preventDefault();
    if (t.open) { const v = await api('GET', `/recipes/${id}/versions/${t.open}`); $('out').innerHTML = `<h2>Version ${v.n}: ${esc(v.content.title)} (read-only)</h2>${contentHtml(v.content)}`; }
    if (t.unc) { await api('DELETE', `/recipes/${id}/contributors/${t.unc}`); home(); }
    if (t.cmp) { const d = await api('GET', `/recipes/${id}/compare?from=${t.cmp}&to=${hist[0].id}`); $('out').innerHTML = '<h2>Comparison</h2>' + sideBySide(d.changes); }
    if (t.restore) { const note = prompt('Change note', 'Restored an older version'); if (note) { await api('POST', `/recipes/${id}/restore`, { versionId: Number(t.restore), note, branch: r.branch || undefined }); home(); } }
  };
}

const show = (v) => (v == null || Array.isArray(v) ? '' : v.item !== undefined ? `${esc(amount(v))} ${esc(v.item)}` : v.text !== undefined ? esc(v.text) : esc(v));
function sideBySide(changes, pick) {
  if (!changes.length) return '<p>No changes.</p>';
  return changes.map((c) => `<div class="side"><div><del>${show(c.from)}</del></div><div><ins>${show(c.to)}</ins></div>
    <small>${c.key.endsWith('Order') ? `${c.key === 'stepOrder' ? 'steps' : 'ingredients'} reordered` : `${esc(c.key.split(':')[0])} ${c.kind}`}</small>${pick && c.conflict ? `<select data-key="${esc(c.key)}"><option value="">Conflict: choose</option><option value="ours">keep mine</option><option value="theirs">take theirs</option></select>` : ''}
    ${pick && !c.conflict ? `<select data-key="${esc(c.key)}"><option value="theirs">take</option><option value="ours">skip</option></select>` : ''}</div>`).join('');
}

async function adminView(msg = '') {
  const [cooks, cats] = await Promise.all([api('GET', '/users'), api('GET', '/categories')]);
  app.innerHTML = `<p><a href="#">All recipes</a></p><h1>Cooks and categories</h1><p class="err" id="msg">${esc(msg)}</p>
    <h2>Cooks</h2><ul>${cooks.map((u) => `<li>${esc(u.name)} (${u.role}) ${u.id !== me.id ? `<a href="#" data-rm="${u.id}">remove</a>` : ''}</li>`).join('')}</ul>
    <button id="inv">Create invite link</button><p id="link"></p>
    <h2>Categories</h2><ul>${cats.map((k) => `<li>${esc(k.name)} <a href="#" data-ren="${k.id}">rename</a> <a href="#" data-dc="${k.id}">delete</a></li>`).join('')}</ul>
    <form id="cat"><input name="name" placeholder="New category" required><button>Add category</button></form>`;
  const run = (p) => p.then(() => adminView()).catch((e) => adminView(e.message));
  document.getElementById('inv').onclick = async () => {
    const { link } = await api('POST', '/invites');
    document.getElementById('link').innerHTML = `Send this link to the new Cook: <input readonly value="${esc(location.origin + link)}">`;
  };
  document.getElementById('cat').onsubmit = (e) => { e.preventDefault(); run(api('POST', '/categories', { name: e.target.name.value })); };
  app.onclick = (e) => {
    const t = e.target.dataset || {};
    if (!t.rm && !t.ren && !t.dc) return;
    e.preventDefault();
    if (t.rm && confirm('Remove this Cook? Their recipes stay.')) run(api('DELETE', `/users/${t.rm}`));
    if (t.ren) { const name = prompt('New name'); if (name) run(api('PATCH', `/categories/${t.ren}`, { name })); }
    if (t.dc && confirm('Delete this category? Recipes in it keep no category.')) run(api('DELETE', `/categories/${t.dc}`));
  };
}

function editView(r) {
  const c = r?.content || { title: '', ingredients: [], steps: [], prepMinutes: '', cookMinutes: '', servings: 4, notes: '' };
  app.innerHTML = `<h1>${r ? 'Edit' : 'New'} recipe</h1><form id="f">
    <input name="title" placeholder="Title" value="${esc(c.title)}" required>
    <input name="prep" type="number" placeholder="Prep minutes" value="${c.prepMinutes ?? ''}"><input name="cook" type="number" placeholder="Cook minutes" value="${c.cookMinutes ?? ''}">
    <input name="servings" type="number" min="1" value="${c.servings}">
    <textarea name="ing" rows="6" placeholder="One per line: amount | item  (200 g | flour, a pinch | salt)">${esc(c.ingredients.map(ingLine).join('\n'))}</textarea>
    <textarea name="steps" rows="6" placeholder="One step per line">${esc(c.steps.map((s) => s.text).join('\n'))}</textarea>
    <textarea name="notes" placeholder="Notes">${esc(c.notes)}</textarea>
    ${r ? '<input name="note" placeholder="Change note" required>' : ''}<button>Save</button><div class="err" id="msg"></div></form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const content = { title: v.title, prepMinutes: v.prep === '' ? null : Number(v.prep), cookMinutes: v.cook === '' ? null : Number(v.cook),
      servings: Number(v.servings), notes: v.notes, ingredients: keepIds(c.ingredients, lines(v.ing).map(parseIng), (i) => i.item), steps: keepIds(c.steps, lines(v.steps).map((text) => ({ text })), (s) => s.text) };
    try {
      const id = r ? r.id : (await api('POST', '/recipes', content)).id;
      if (r) await api('PUT', `/recipes/${id}`, { content, note: v.note, branch: r.branch || undefined });
      nav(`recipe/${id}${r?.branch ? '?branch=' + r.branch : ''}`);
      home();
    } catch (err) { document.getElementById('msg').textContent = err.message; }
  };
}
home();
