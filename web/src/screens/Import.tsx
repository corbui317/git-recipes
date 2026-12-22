import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAct } from '../hooks';
import { Msg } from '../Shell';

// The draft opens in the editor and nothing is saved until the Cook saves.
export function Import() {
  const nav = useNavigate();
  const { msg, setMsg, run, form } = useAct();
  return (
    <>
      <h1>Import from a link</h1>
      <form id="f" className="stack" onSubmit={form((v) => {
        setMsg('Reading the page…');
        return run(async () => nav('/new', { state: { draft: await api('POST', '/import', v) } }));
      })}>
        <input name="url" type="url" placeholder="Address of a recipe page" required /><button className="primary">Import</button>
      </form>
      <Msg text={msg} />
      <p className="muted">Works on pages that carry their recipe data for search engines. You can fix anything before it's saved.</p>
    </>
  );
}
