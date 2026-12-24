import { api, exportUrl } from '../../lib/api';
import { fileName, mailto, recipeText, shareUrl } from '../../lib/share';
import { useAct } from '../../hooks';
import { Dialog, Msg } from '../../Shell';
import { Copy } from '../settings/common';
import type { RecipeFull } from '../../lib/types';

// Ways to give a Recipe to someone. Email, text and JSON carry what is on screen; the link always shows the Main line.
export function Share({ r, reload, onClose }: { r: RecipeFull; reload: () => void; onClose: () => void }) {
  const { msg, run } = useAct(reload);
  const c = r.content, link = r.shareToken ? shareUrl(r.shareToken) : undefined;
  const save = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...c, source: r.source ?? null }, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: fileName(c.title) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // Closing the phone's share menu without choosing is not an error.
  const send = () => run(() => navigator.share({ title: c.title, text: recipeText(c, link) }).catch((e) => { if (e.name !== 'AbortError') throw e; }));
  return (
    <Dialog onClose={onClose}>{(close) => <>
      <h2>Share {c.title}</h2>
      <h3>Link</h3>
      {link ? <>
        <Copy value={link} />
        <p className="muted">Anyone with this link who can reach this server sees only this recipe{r.branches.length > 0 && ' (its Main line)'}, without an account.</p>
        {r.canManage && <button onClick={() => confirm('Turn off this link? Anyone you sent it to can no longer open it.') && run(() => api('DELETE', `/recipes/${r.id}/share`))}>Turn off link</button>}
      </> : r.canManage ? <>
        <p className="muted">Make a link that shows only this recipe, without an account. You can turn it off again.</p>
        <button className="primary" onClick={() => run(() => api('POST', `/recipes/${r.id}/share`))}>Make a link</button>
      </> : <p className="muted">Only {r.ownerName} or an Admin can make a link for this recipe.</p>}
      <h3>Send or save</h3>
      <div className="row">
        <a className="btn" href={mailto(c, link)}>Email</a>
        {'share' in navigator && <button onClick={send}>Other apps…</button>}
        <button onClick={save}>Download JSON</button>
      </div>
      <details><summary>Copy as text</summary><textarea readOnly rows={8} aria-label="Recipe as text" value={recipeText(c, link)} onFocus={(e) => e.target.select()} /></details>
      <p><a href={exportUrl(r.id)}>Export with full history</a> <span className="muted">(JSON with every Version and the Cook log)</span></p>
      <Msg text={msg} />
      <div className="row"><button onClick={close}>Close</button></div>
    </>}</Dialog>
  );
}
