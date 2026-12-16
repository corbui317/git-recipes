import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { Msg } from '../Shell';

// The draft opens in the editor and nothing is saved until the Cook saves.
export function Import() {
  const nav = useNavigate();
  const [msg, setMsg] = useState('');
  return (
    <>
      <h1>Import from a link</h1>
      <form id="f" className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(e.currentTarget));
        setMsg('Reading the page…');
        try { nav('/new', { state: { draft: await api('POST', '/import', v) } }); } catch (err: any) { setMsg(err.message); }
      }}>
        <input name="url" type="url" placeholder="Address of a recipe page" required /><button className="primary">Import</button>
      </form>
      <Msg text={msg} />
      <p className="muted">Works on pages that carry their recipe data for search engines. You can fix anything before it's saved.</p>
    </>
  );
}
