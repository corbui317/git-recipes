// The Cook's choice (light, dark or system) is saved on their account and cached here so the page never flashes.
const toolbars = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')].map((meta) => ({ meta, device: meta.media }));
const show = (t: string | null) => {
  const picked = t === 'light' || t === 'dark';
  if (picked) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  for (const { meta, device } of toolbars) meta.media = !picked ? device : device.includes(t) ? 'all' : 'not all';
};
export const applyTheme = (t: string) => { localStorage.setItem('theme', t); show(t); };
show(localStorage.getItem('theme'));
