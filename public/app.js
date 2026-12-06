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
const parseIng = (line, old) => {
  const [a, ...rest] = line.split('|');
  const item = rest.join('|').trim(), amt = a.trim();
  const m = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(amt);
  const prev = old.find((o) => o.item === item);
  return { id: prev?.id, item, ...(m ? { qty: Number(m[1]), unit: m[2] || null } : { text: amt || null }) };
};
const parseSteps = (txt, old) => txt.split('\n').filter((l) => l.trim()).map((t, n) => ({ id: old[n]?.id, text: t.trim() }));
const nav = (h) => { location.hash = h; };

async function home() {
  try { await api('GET', '/me'); } catch { return loginView(); }
  const h = location.hash.slice(1);
  if (h.startsWith('recipe/')) return recipeView(h.split('/')[1], new URLSearchParams(h.split('?')[1] || ''));
  if (h === 'new') return editView(null);
  return listView();
}
window.onhashchange = home;

async function listView(qs = '') {
  const [list, cats] = await Promise.all([api('GET', '/recipes' + qs), api('GET', '/categories')]);
  app.innerHTML = `<h1>Git Recipes</h1><form id="s"><input name="q" placeholder="Title"><input name="ingredient" placeholder="Ingredient">
    <input name="tag" placeholder="Tag"><select name="category"><option value="">Any category</option>${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
    <button>Search</button></form>
    <ul>${list.map((r) => `<li><a href="#recipe/${r.id}">${esc(r.title)}</a> ${r.tags.map(esc).join(', ')}</li>`).join('')}</ul>
    <button id="new">New recipe</button> <button id="out">Log out</button>`;
  document.getElementById('s').onsubmit = (e) => {
    e.preventDefault();
    listView('?' + new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v)));
  };
  document.getElementById('new').onclick = () => nav('new');
  document.getElementById('out').onclick = async () => { await api('POST', '/logout'); loginView(); };
}

async function recipeView(id, q) {
  const qs = new URLSearchParams([...q].filter(([k]) => k === 'branch' || k === 'servings'));
  const r = await api('GET', `/recipes/${id}?${qs}`);
  const c = r.content, hist = await api('GET', `/recipes/${id}/versions${r.branch ? '?branch=' + r.branch : ''}`);
  const f = r.fork;
  app.innerHTML = `<p><a href="#">All recipes</a></p><h1>${esc(c.title)}</h1>
    <p>by ${esc(r.ownerName)} ${r.category ? '· ' + esc(r.category.name) : ''} ${r.tags.map(esc).join(', ')}
    ${f ? (f.originalDeleted ? '<br>original deleted' : `<br>forked from <a href="#recipe/${f.originalId}">${esc(f.originalTitle)}</a>, version ${f.versionN}${f.newVersions ? ` · Original has ${f.newVersions} new version${f.newVersions > 1 ? 's' : ''}` : ''}`) : ''}</p>
    <p>Prep ${c.prepMinutes ?? '–'} min · Cook ${c.cookMinutes ?? '–'} min · Servings
    <input id="sv" type="number" min="1" value="${c.servings}" style="width:5rem"></p>
    <ul>${c.ingredients.map((i) => `<li>${esc(amount(i))} ${esc(i.item)}</li>`).join('')}</ul>
    <ol>${c.steps.map((s) => `<li>${esc(s.text)}</li>`).join('')}</ol><p>${esc(c.notes)}</p>
    <p>Line: <select id="br"><option value="">Main line</option>${r.branches.map((b) => `<option value="${b.id}" ${b.id === r.branch ? 'selected' : ''}>${esc(b.name)}${b.merged ? ' (merged)' : ''}</option>`).join('')}</select></p>
    <button id="fork">Fork</button> <a href="/api/recipes/${id}/export">Export</a>
    ${r.canEdit ? `<button id="edit">Edit</button> <button id="nb">Start branch</button>
      ${r.branch ? '<button id="merge">Merge branch</button> <button id="drop">Throw away branch</button>' : ''}
      ${f && !f.originalDeleted && f.newVersions ? '<button id="pull">Pull</button>' : ''}` : ''}
    <div id="msg" class="err"></div>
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
    if (!t.open && !t.cmp && !t.restore) return;
    e.preventDefault();
    if (t.open) { const v = await api('GET', `/recipes/${id}/versions/${t.open}`); $('out').innerHTML = `<h2>Version ${v.n} (read-only)</h2><pre>${esc(JSON.stringify(v.content, null, 1))}</pre>`; }
    if (t.cmp) { const d = await api('GET', `/recipes/${id}/compare?from=${t.cmp}&to=${hist[0].id}`); $('out').innerHTML = '<h2>Comparison</h2>' + sideBySide(d.changes); }
    if (t.restore) { const note = prompt('Change note', 'Restored an older version'); if (note) { await api('POST', `/recipes/${id}/restore`, { versionId: Number(t.restore), note, branch: r.branch || undefined }); home(); } }
  };
}

const show = (v) => (v == null ? '' : v.item !== undefined ? `${esc(amount(v))} ${esc(v.item)}` : v.text !== undefined ? esc(v.text) : esc(v));
function sideBySide(changes, pick) {
  if (!changes.length) return '<p>No changes.</p>';
  return changes.map((c) => `<div class="side"><div><del>${show(c.from)}</del></div><div><ins>${show(c.to)}</ins></div>
    <small>${esc(c.key.split(':')[0])} ${c.kind}</small>${pick && c.conflict ? `<select data-key="${esc(c.key)}"><option value="">Conflict: choose</option><option value="ours">keep mine</option><option value="theirs">take theirs</option></select>` : ''}
    ${pick && !c.conflict ? `<select data-key="${esc(c.key)}"><option value="theirs">take</option><option value="ours">skip</option></select>` : ''}</div>`).join('');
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
      servings: Number(v.servings), notes: v.notes, ingredients: v.ing.split('\n').filter((l) => l.trim()).map((l) => parseIng(l, c.ingredients)), steps: parseSteps(v.steps, c.steps) };
    try {
      const id = r ? r.id : (await api('POST', '/recipes', content)).id;
      if (r) await api('PUT', `/recipes/${id}`, { content, note: v.note, branch: r.branch || undefined });
      nav(`recipe/${id}${r?.branch ? '?branch=' + r.branch : ''}`);
      home();
    } catch (err) { document.getElementById('msg').textContent = err.message; }
  };
}
home();
