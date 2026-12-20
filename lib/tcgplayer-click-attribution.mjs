// Diagnostic first-party click intent only. Never change or follow a paid URL.
export function tcgplayerClickPayload({ href, marker, pathname, search, trusted, consent }) {
  if (trusted !== true || consent !== true || marker !== 'mew-ex-152-vs-158' || pathname !== '/guides/mew-ex-152-vs-158') return null;
  if (typeof href !== 'string' || !/^https:\/\/partner\.tcgplayer\.com\/[A-Za-z0-9]{4,64}$/.test(href)) return null;
  const params = new URLSearchParams(search);
  const single = (key, pattern) => {
    const values = params.getAll(key);
    if (values.length !== 1) return '';
    const value = values[0].trim().toLowerCase();
    return pattern.test(value) ? value : '';
  };
  const campaign = single('campaign', /^[a-z0-9][a-z0-9_-]{0,79}$/);
  const source = single('source', /^[a-z0-9][a-z0-9_-]{0,39}$/);
  const tagged = campaign && source && !['none', 'page', 'site'].includes(source);
  return {
    destination: 'tcgplayer_affiliate', path: pathname, vertical: 'tc',
    campaign: tagged ? campaign : 'none', source: tagged ? source : 'mew_30th_guide',
  };
}
