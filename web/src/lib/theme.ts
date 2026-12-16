// The Cook's choice (light, dark or system) is saved on their account and cached here so the page never flashes.
export const applyTheme = (t: string) => {
  localStorage.setItem('theme', t);
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
};
const cached = localStorage.getItem('theme');
if (cached === 'light' || cached === 'dark') document.documentElement.dataset.theme = cached;
