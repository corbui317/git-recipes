// The old app kept its place in the address after the #, with no slash: #recipe/5, #invite=…, #reset=…, #oidc_error=….
// Links people already hold (and the ones the server makes) keep working: they become router paths.
export function routePath(hash: string): string {
  const h = hash.replace(/^#/, '');
  if (h.startsWith('/')) return h;
  if (h.startsWith('reset=')) return '/reset/' + h.slice('reset='.length);
  if (/^(invite|oidc_error|password)(=|$)/.test(h)) return '/?' + h;
  return '/' + h;
}
export const fixHash = () => {
  const want = routePath(location.hash);
  if (want !== location.hash.replace(/^#/, '') && (location.hash || want !== '/')) history.replaceState(null, '', '#' + want);
};
