import { api } from '../../lib/api';
import { today } from '../../lib/format';
import { useAct, useLoad } from '../../hooks';
import { Msg, Waiting } from '../../Shell';

type LogEntry = { id: number; date: string; cookName: string; versionN: number; branchName?: string; note: string; canEdit: boolean; canDelete: boolean };
export function LogTab({ id }: { id: string }) {
  const { data: log, error, reload } = useLoad(() => api<LogEntry[]>('GET', `/recipes/${id}/cooklog`), [id]);
  const { msg, run, form } = useAct(reload);
  if (!log) return <Waiting error={error} />;
  return (
    <>
      <h2>Cook log</h2>
      <ul>
        {log.map((e) => (
          <li key={e.id}><b>{e.date}</b> · {e.cookName} · version {e.versionN}{e.branchName ? ' on ' + e.branchName : ''}<br />{e.note}{' '}
            {e.canEdit && <button className="link" onClick={() => run(async () => { const note = prompt('Note', e.note); if (note) await api('PUT', `/recipes/${id}/cooklog/${e.id}`, { note }); })}>edit</button>}{' '}
            {e.canDelete && <button className="link" onClick={() => run(async () => { if (confirm('Delete this entry?')) await api('DELETE', `/recipes/${id}/cooklog/${e.id}`); })}>delete</button>}</li>
        ))}
        {!log.length && <li className="muted">Nobody has logged cooking this yet.</li>}
      </ul>
      <form id="lf" className="row" onSubmit={form((v, f) => run(() => api('POST', `/recipes/${id}/cooklog`, v)).then((ok) => ok && f.reset()))}>
        <input type="date" name="date" defaultValue={today()} /><input name="note" placeholder="How did it go?" required style={{ flex: '1 1 14rem' }} /><button className="primary">Add entry</button>
      </form>
      {(msg || error) && <Msg text={msg || error} />}
    </>
  );
}
