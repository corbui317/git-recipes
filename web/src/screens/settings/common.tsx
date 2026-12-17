import { useRef, useState } from 'react';
import { prompted } from '../../lib/passkey';

// A link or token in a read-only box with a Copy button. Clipboard needs HTTPS; on plain HTTP just select the text so Ctrl/Cmd+C works.
export function Copy({ value, button }: { value: string; button?: boolean }) {
  const el = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('Copy');
  return <div className="copy"><input ref={el} readOnly value={value} aria-label="Copy this" />{button !== false &&
    <button onClick={() => { el.current?.select(); (navigator.clipboard?.writeText(value) ?? Promise.reject()).then(() => setLabel('Copied'), () => setLabel('Press Ctrl+C')); }}>{label}</button>}</div>;
}

// Every page: a message line, "do it then redraw", and a form helper.
export function useAct(reload: () => void) {
  const [msg, setMsg] = useState('');
  const run = (fn: () => Promise<unknown>, ok = '') => fn().then(() => { setMsg(ok); reload(); }, (e) => { setMsg(prompted(e).message); reload(); });
  const form = (fn: (v: Record<string, string>, f: HTMLFormElement) => Promise<unknown>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = e.currentTarget; fn(Object.fromEntries(new FormData(f)) as Record<string, string>, f);
  };
  return { msg, setMsg, run, form };
}
export const Page = ({ title, msg, children }: { title: string; msg: string; children: React.ReactNode }) =>
  <><h1>{title}</h1><p className="err" role="status">{msg}</p>{children}</>;
