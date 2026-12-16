import './lib/theme'; // the cached theme goes on before anything draws
import './style.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { fixHash } from './lib/hash';
import { App } from './App';

fixHash();
window.addEventListener('hashchange', fixHash);
createRoot(document.getElementById('app')!).render(<StrictMode><HashRouter><App /></HashRouter></StrictMode>);

// The service worker caches the app shell only; it needs https or localhost, so on plain http it is simply skipped.
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
