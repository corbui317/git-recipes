import { useParams } from 'react-router-dom';
import { api, sharedCoverUrl } from '../lib/api';
import { useLoad } from '../hooks';
import { Waiting } from '../Shell';
import { Page } from './recipe/Page';
import type { Content } from '../lib/types';

// What a Share link opens: one Recipe, view-only, with no way into the rest of the app.
export function Shared() {
  const token = useParams().token!;
  const { data: r, error } = useLoad(() => api<{ content: Content; source: string | null; coverAt: string | null }>('GET', `/shared/${encodeURIComponent(token)}`), [token]);
  return (
    <main>
      {!r || error ? <Waiting error={error} /> : <>
        <div className={`top ${r.coverAt ? 'has-cover' : ''}`}>
          {r.coverAt && <img className="hero" alt="" src={sharedCoverUrl(token, r.coverAt)} />}
          <div>
            <h1>{r.content.title}</h1>
            {r.source && <p className="muted">Source: <a href={r.source} rel="noreferrer noopener">{r.source}</a></p>}
            <div className="row noprint"><button onClick={() => window.print()}>Print</button></div>
          </div>
        </div>
        <Page c={r.content} />
      </>}
    </main>
  );
}
