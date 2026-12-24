import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { back, changedContent, clearPlace, draftOf, hasChanges, keptStep, loadPlace, next, placeKey, saveKinds, savePlace, tick, type Draft, type Kind, type Marks, type Place } from '../lib/cook';
import { amount, today } from '../lib/format';
import { loadFailed, useAct, useLoad } from '../hooks';
import { useStore } from '../store';
import { Msg, Waiting } from '../Shell';
import { IngredientRows, StepRows } from './Rows';
import type { Content, RecipeFull, Version } from '../lib/types';

// `key` is the line being cooked; `from` is the one it was saved from, so the screen stays up while the address changes.
type Session = Place & { key: string; from?: string; recipeId: string; branch: number | null; saved: Content; shown: Content; canEdit: boolean; branchName?: string };
type Ask = { is: 'keys' } | { is: 'toss' } | { is: 'save'; kinds: Kind[]; branchName?: string };

const placeOf = ({ versionId, servings, ticks, current, draft, mine }: Session): Place => ({ versionId, servings, ticks, current, draft, mine });
const lineQuery = (branch: number | null, more: Record<string, string> = {}) => new URLSearchParams({ ...(branch ? { branch: String(branch) } : {}), ...more });

export function Cook() {
  const id = useParams().id!, [q] = useSearchParams(), nav = useNavigate();
  const branch = Number(q.get('branch')) || null;
  const cookId = useStore((s) => s.me)!.id;
  const key = placeKey(cookId, id, branch);
  const [s, setSession] = useState<Session>();
  const live = s && (s.key === key || s.from === key) ? s : undefined;

  // The Recipe, and where this Cook had got to in it.
  const { data, error } = useLoad(async () => {
    const info = await api<RecipeFull>('GET', `/recipes/${id}?${lineQuery(branch)}`).catch((e) => {
      // a thrown-away Branch: forget it and cook the Main line
      if (branch && e.status === 404) { clearPlace(key); nav(`/cook/${id}`, { replace: true }); }
      throw e;
    });
    let place = loadPlace(key), content: Content | undefined;
    if (place) {
      content = await api<Version>('GET', `/recipes/${id}/versions/${place.versionId}`).then((v) => v.content, (e) => {
        if (e.status !== 404) throw e;
        clearPlace(key); place = null; return undefined;
      });
    }
    return { key, info, place, content };
  }, [key]);

  const [sv, setSv] = useState(q.get('servings') || null); // null until typed in
  const [startedOver, setStartedOver] = useState<string>();
  const [done, setDone] = useState(false);
  const [tab, setTab] = useState<'ings' | 'steps'>('steps');
  const [ask, setAsk] = useState<Ask>();
  const [newestId, setNewestId] = useState<number>();
  const [saving, setSaving] = useState(false);
  const { msg, setMsg, run, form } = useAct();
  const ingPanel = useRef<HTMLElement>(null), stepPanel = useRef<HTMLElement>(null);

  // Loads the Version the place names, as saved and as scaled by the server.
  const open = async (recipeId: string, line: number | null, lineKey: string, place: Place, from?: string) => {
    const at = `/recipes/${recipeId}/versions/${place.versionId}`;
    const [info, saved, shown] = await Promise.all([
      api<RecipeFull>('GET', `/recipes/${recipeId}?${lineQuery(line)}`),
      api<Version>('GET', at),
      api<Version>('GET', `${at}?servings=${place.servings}`),
    ]);
    const steps = shown.content.steps;
    if (!steps.length) setTab('ings'); // else a phone opens on an empty tab
    setSession({
      ...place, key: lineKey, from, recipeId, branch: line, saved: saved.content, shown: shown.content,
      current: steps.some((x) => x.id === place.current) ? place.current : steps[0]?.id ?? null,
      canEdit: info.canEdit, branchName: info.branches.find((b) => b.id === line)?.name,
    });
  };

  useEffect(() => { if (s) savePlace(s.key, placeOf(s)); }, [s]);

  const cooking = !!live && !done;
  const wake = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (!live) return;
    const keepAwake = async () => { try { wake.current = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* no wake lock here */ } };
    const vis = () => { if (document.visibilityState === 'visible') keepAwake(); };
    keepAwake();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); wake.current?.release?.().catch(() => {}); wake.current = null; };
  }, [!!live]);

  // Brings the current Step into view: 140 ms, or at once with reduced motion.
  useEffect(() => {
    const p = stepPanel.current, li = p?.querySelector<HTMLElement>('li.on');
    if (!p || !li) return;
    const from = p.scrollTop, to = Math.max(0, li.offsetTop - p.clientHeight * 0.18), t0 = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { p.scrollTop = to; return; }
    let frame = requestAnimationFrame(function glide(t) {
      const k = Math.min(1, Math.max(0, (t - t0) / 140));
      p.scrollTop = from + (to - from) * (1 - (1 - k) ** 3);
      if (k < 1) frame = requestAnimationFrame(glide);
    });
    return () => cancelAnimationFrame(frame);
  }, [live?.current, live?.shown, tab, cooking, !live?.draft]);

  const mark = (m: Marks) => { setMsg(''); setSession({ ...s!, ticks: m.ticks, current: m.current }); };
  const goNext = () => { const { done: over, ...m } = next(live!.shown.steps, live!); mark(m); if (over) setDone(true); };
  const goBack = () => mark(back(live!.shown.steps, live!));
  const toggle = (tid: string, on: boolean) => mark(tick(live!.shown.steps, live!, tid, on));
  const setDraft = (draft: Draft | null) => { setMsg(''); setSession({ ...s!, draft }); };
  const edit = () => { setNewestId(undefined); setDraft(draftOf(live!.saved, live!.shown)); };
  const cancel = () => (hasChanges(live!.saved, live!.shown, live!.draft!) ? setAsk({ is: 'toss' }) : setDraft(null));
  const leave = () => nav(`/recipe/${live!.recipeId}?${lineQuery(live!.branch, { servings: String(live!.servings) })}`);
  const finish = () => { clearPlace(live!.key); leave(); };

  // layout effect: listening from the moment the screen shows, so an early key isn't lost
  useLayoutEffect(() => {
    if (!cooking) return;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (live!.draft) { if (e.key === 'Escape') { e.preventDefault(); cancel(); } return; }
      const t = e.target as Element;
      if (t.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable]')) return;
      const hit = { ArrowRight: goNext, ArrowLeft: goBack, f: edit, F: edit, Escape: leave, '?': () => setAsk({ is: 'keys' }) }[e.key];
      if (hit) { e.preventDefault(); if (!e.repeat || e.key.startsWith('Arrow')) hit(); }
      else if (e.key === ' ') {
        if (t.closest?.('button, input') || !live!.current) return;
        e.preventDefault(); if (!e.repeat) toggle(live!.current, !live!.ticks.includes(live!.current));
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !t.closest?.('.panel')) {
        e.preventDefault();
        const panel = stepPanel.current?.offsetParent ? stepPanel.current : ingPanel.current;
        panel?.scrollBy(0, e.key === 'ArrowDown' ? 90 : -90);
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  });

  if (!live) {
    if (!data || data.key !== key) return <Waiting error={error} />;
    const { info, place, content } = data;
    const servings = sv ?? String(info.content.servings);
    if (place && content && startedOver !== key) {
      const n = content.steps.findIndex((x) => x.id === place.current);
      return (
        <>
          <h1>{content.title}</h1>
          <div className="panel cook">
            <h2>You were cooking this</h2>
            <p>{content.steps.length ? `Step ${Math.max(0, n) + 1} of ${content.steps.length}, ` : ''}for {place.servings}{place.draft ? ', with changes you haven’t saved' : ''}.</p>
            <div className="row">
              <button className="primary" onClick={() => run(() => open(id, branch, key, place))}>Carry on</button>
              <button onClick={() => { clearPlace(key); setStartedOver(key); }}>Start again</button>
            </div>
          </div>
          <Msg text={msg} />
        </>
      );
    }
    return (
      <>
        <h1>{info.content.title}</h1>
        <form id="sf" className="row cook" onSubmit={form(() => run(() => {
          setDone(false); setTab('steps');
          return open(id, branch, key, { versionId: info.version.id, servings: Number(servings), ticks: [], current: null, draft: null, mine: false });
        }))}>
          <label>How many servings? <input name="sv" id="sv" type="number" min="1" step="any" required value={servings} onChange={(e) => setSv(e.target.value)} /></label>
          <button className="primary">Start cooking</button>
        </form>
        <Msg text={msg} />
      </>
    );
  }

  const c = live.shown, steps = c.steps, draft = live.draft;
  if (done) {
    const forked = live.mine && !live.branch;
    return (
      <div className="cook">
        <h1>{c.title}</h1>
        <h2>All done!</h2>
        {(live.mine || live.branch) && <p className="muted">This goes on {forked ? 'your fork' : `the branch ${live.branchName}`}, because that’s what you cooked.</p>}
        <form id="lf" className="stack" onSubmit={form((f) => run(async () => {
          if (f.note.trim()) await api('POST', `/recipes/${live.recipeId}/cooklog`, { ...f, versionId: live.versionId });
          finish();
        }))}>
          <input type="date" name="date" defaultValue={today()} /><input name="note" placeholder="Add to the Cook log: how did it go?" /><button className="primary">Add to Cook log</button>
        </form>
        <div className="row"><button onClick={() => setDone(false)}>← Back to the steps</button><button onClick={finish}>Finish</button></div>
        <Msg text={msg} />
      </div>
    );
  }

  const n = Math.max(0, steps.findIndex((x) => x.id === live.current)), last = n >= steps.length - 1;
  const has = (x: string) => live.ticks.includes(x);
  const count = (list: { id: string }[]) => `${list.filter((x) => has(x.id)).length} of ${list.length} ticked`;
  const editLabel = live.mine ? 'Change' : live.canEdit ? 'Fork or branch' : 'Fork';
  const where = live.branch ? `Branch: ${live.branchName}` : live.mine ? `Your fork: ${c.title}` : '';

  // What saving offers depends on who is cooking which line, asked again now in case that changed.
  const askToSave = () => run(async () => {
    if (!hasChanges(live.saved, c, draft!)) throw new Error('You haven’t changed anything yet.');
    const info = await api<RecipeFull>('GET', `/recipes/${live.recipeId}?${lineQuery(live.branch)}`).catch((e) => { throw new Error(loadFailed(e)); });
    const merged = !!info.branches.find((b) => b.id === live.branch)?.merged;
    const kinds = saveKinds({ mine: live.mine, canEdit: info.canEdit, onBranch: !!live.branch, merged });
    setAsk({ is: 'save', kinds, branchName: live.branchName });
  });

  const save = async (kind: Kind, name: string, note: string) => {
    let content = changedContent(live.saved, c, draft!), recipeId = live.recipeId, line = live.branch, versionId: number;
    const from = `/recipes/${recipeId}`;
    if (kind === 'fork') {
      content = { ...content, title: name };
      const r = await api('POST', `${from}/fork`, { versionId: live.versionId, content, note });
      recipeId = String(r.id); line = null; versionId = r.versionId;
    } else if (kind === 'branch') {
      const r = await api('POST', `${from}/branches`, { name, versionId: live.versionId, content, note });
      line = r.id; versionId = r.versionId;
    } else {
      versionId = (await api('PUT', from, { content, note, branch: line ?? undefined, baseVersionId: newestId ?? live.versionId })
        .catch((e) => { if (e.status === 409 && e.data.newestVersionId) setNewestId(e.data.newestVersionId); throw e; })).versionId;
    }
    // Saved. Move the place to where the change went, then carry on cooking it.
    const lineKey = placeKey(cookId, recipeId, line);
    const place: Place = { ...placeOf(live), current: keptStep(c.steps, content.steps, live.current), versionId, draft: null, mine: true };
    if (lineKey !== live.key) clearPlace(live.key);
    savePlace(lineKey, place);
    setNewestId(undefined);
    await open(recipeId, line, lineKey, place, live.key).catch((e) => { setSession(undefined); throw e; })
      .finally(() => { setAsk(undefined); nav(`/cook/${recipeId}?${lineQuery(line)}`, { replace: true }); });
  };

  const hints: [string, string, boolean?][] = draft ? [['Esc', 'Cancel']]
    : [['←', 'Back', true], ['→', last ? 'Done' : 'Next'], ['Space', live.current && has(live.current) ? 'Untick' : 'Tick'], ['F', live.mine ? 'Change' : 'Fork', true], ['?', 'More']];
  return (
    <div className="cooking">
      <div className="head">
        <div><h1>{c.title}</h1><span className="muted">for {c.servings}</span>{where && <span className="chip">{where}</span>}</div>
        {!draft && <><button onClick={edit}>{editLabel}</button><button onClick={leave}>Leave</button></>}
      </div>
      <div className="swap" role="tablist">
        <button role="tab" aria-selected={tab === 'ings'} onClick={() => setTab('ings')}>Ingredients</button>
        <button role="tab" aria-selected={tab === 'steps'} onClick={() => setTab('steps')}>Steps</button>
      </div>
      <div className="panels" data-tab={tab}>
        <section className="panel ings" ref={ingPanel} tabIndex={0} aria-label="Ingredients">
          <h2>Ingredients <span>{draft ? `for ${c.servings}` : count(c.ingredients)}</span></h2>
          {draft ? <IngredientRows rows={draft.ings} set={(ings) => setDraft({ ...draft, ings })} /> : c.ingredients.map((i) => (
            <label key={i.id} className={has(i.id) ? 'ing off' : 'ing'}><input type="checkbox" checked={has(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} /><span><b>{amount(i)}</b> {i.item}</span></label>
          ))}
        </section>
        <section className="panel method" ref={stepPanel} tabIndex={0} aria-label="Steps">
          <h2>Steps <span>{!draft && count(steps)}</span></h2>
          {draft ? <StepRows rows={draft.steps} set={(rows) => setDraft({ ...draft, steps: rows })} /> : (
            <ol>
              {steps.map((x, i) => (
                <li key={x.id} className={i === n ? 'on' : ''} aria-current={i === n ? 'step' : undefined}>
                  <input type="checkbox" aria-label={`Step ${i + 1} done`} checked={has(x.id)} onChange={(e) => toggle(x.id, e.target.checked)} />
                  <button onClick={() => mark({ ticks: live.ticks, current: x.id })}><small>Step {i + 1}</small><span className={has(x.id) ? 'off' : ''}>{x.text}</span></button>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      {!ask && <Msg text={msg} />}
      <div className="bar">
        {draft ? <button onClick={cancel}>Cancel</button> : steps.length > 0 && <button disabled={n === 0} onClick={goBack}>← Back</button>}
        {!draft && steps.length > 0 && <p>Step {n + 1} of {steps.length}</p>}
        <button className="hints" aria-label={draft ? 'Cancel changes' : 'Keyboard shortcuts'} onClick={() => (draft ? cancel() : setAsk({ is: 'keys' }))}>
          {hints.map(([k, what, wide]) => <span key={k} className={wide ? 'wide' : ''}><kbd>{k}</kbd>{what}</span>)}
        </button>
        {draft ? <button className="primary" onClick={askToSave}>Save…</button> : <button className="primary" onClick={goNext}>{last ? 'Done' : 'Next →'}</button>}
      </div>
      {ask && (
        <Dialog onClose={() => { setAsk(undefined); setNewestId(undefined); setMsg(''); }}>{(close) => ask.is === 'keys' ? (
          <>
            <h2>Shortcuts</h2>
            <dl>
              {[['→', 'Next step, and tick this one'], ['←', 'Previous step'], ['↑ ↓', 'Scroll'], ['Space', 'Tick or untick this step'], ['F', editLabel], ['Esc', 'Leave cook mode'], ['?', 'Show this list']].map(([k, what]) => (
                <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>
              ))}
            </dl>
            <div className="acts"><button className="primary" onClick={close}>Close</button></div>
          </>
        ) : ask.is === 'toss' ? (
          <>
            <h2>Throw away your changes?</h2>
            <p>They haven’t been saved.</p>
            <div className="acts"><button onClick={() => { setDraft(null); close(); }}>Throw away</button><button className="primary" data-focus onClick={close}>Keep editing</button></div>
          </>
        ) : (
          <SaveForm ask={ask} title={c.title} saving={saving} again={!!newestId} msg={msg} close={close}
            save={(kind, name, note) => { setSaving(true); run(() => save(kind, name, note), kind === 'fork' ? 'Saved. You’re now cooking your fork.' : 'Saved. Carry on cooking.').finally(() => setSaving(false)); }} />
        )}</Dialog>
      )}
    </div>
  );
}

function Dialog({ children, onClose }: { children: (close: () => void) => ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // focus after opening: showModal() would otherwise take the first control, over React's autoFocus
  useEffect(() => { ref.current!.showModal(); ref.current!.querySelector<HTMLElement>('[data-focus]')?.focus(); }, []);
  return <dialog ref={ref} onClose={onClose}>{children(() => ref.current!.close())}</dialog>;
}

function SaveForm({ ask, title, saving, again, msg, close, save }: {
  ask: Extract<Ask, { is: 'save' }>; title: string; saving: boolean; again: boolean; msg: string; close: () => void; save: (kind: Kind, name: string, note: string) => void;
}) {
  const [kind, setKind] = useState(ask.kinds[0]);
  const choice: Record<Kind, [string, string]> = {
    same: ['Save to this branch', `A new version on ${ask.branchName}.`],
    branch: ['Save as a branch', 'Try it now, merge it into the recipe later if it’s better.'],
    fork: ['Save as a fork', 'A separate recipe of its own.'],
  };
  const cooked = `Cooked ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      save(kind, String(f.get('name') ?? ''), String(f.get('note')).trim() || 'Changed while cooking');
    }}>
      <h2>{ask.kinds.length === 1 && kind === 'fork' ? 'Save as your fork' : 'Save your change'}</h2>
      {ask.kinds.length > 1 && ask.kinds.map((k) => (
        <label key={k} className="pick"><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /><span>{choice[k][0]}<small>{choice[k][1]}</small></span></label>
      ))}
      {kind !== 'same' && <label key={kind}>{kind === 'fork' ? 'Fork title' : 'Branch name'}<input name="name" required maxLength={kind === 'fork' ? 200 : 40} defaultValue={kind === 'fork' ? title : cooked} /></label>}
      <label>What did you change?<input name="note" maxLength={500} defaultValue="Changed while cooking" /></label>
      <Msg text={msg} />
      <div className="acts"><button type="button" onClick={close}>Keep editing</button><button className="primary" data-focus disabled={saving}>{again ? 'Save anyway' : 'Save and carry on'}</button></div>
    </form>
  );
}
