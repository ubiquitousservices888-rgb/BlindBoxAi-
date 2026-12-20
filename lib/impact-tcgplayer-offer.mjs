// Server-only configuration reader. Never accept proof from a visitor.
// No network, redirect following, synthetic clicks or provider-data logging.
const GUIDE = 'mew-ex-152-vs-158';
const SITE = 'https://blindboxai.com';
const MAX_AGE = 24 * 60 * 60 * 1000;
function cleanId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}
function canonicalHttps(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash && u.href === value ? u : null;
  } catch { return null; }
}
function fresh(value, now) {
  const timestamp = Date.parse(value);
  return typeof value === 'string' && Number.isFinite(timestamp) && Number.isFinite(now) && timestamp <= now && now - timestamp <= MAX_AGE;
}
// This is an internal operator-verified record, NOT an asserted Impact API schema.
export function approvedTcgplayerOffer(env, guideId, now = Date.now()) {
  if (guideId !== GUIDE || env?.VERCEL_ENV !== 'production' || env?.VERCEL_GIT_COMMIT_REF !== 'main' || env?.BLINDBOX_IMPACT_ENABLED !== 'true') return null;
  try {
    const raw = env.BLINDBOX_IMPACT_OFFER_REGISTRY;
    if (typeof raw !== 'string' || raw.length > 16384) return null;
    const { contract, offers } = JSON.parse(raw);
    if (contract?.brand !== 'TCGplayer' || contract.status !== 'active' || !cleanId(contract.id) || !cleanId(contract.evidenceId) || !fresh(contract.checkedAt, now) || contract.approvedMediaProperty !== SITE || !cleanId(contract.mediaPropertyId) || (contract.endsAt != null && !(Date.parse(contract.endsAt) > now))) return null;
    if (!Array.isArray(offers) || offers.length > 32) return null;
    const matches = offers.filter(o => o?.guideId === guideId);
    if (matches.length !== 1) return null;
    const o = matches[0];
    const p = o.proof;
    const link = canonicalHttps(o.trackingUrl);
    const destination = canonicalHttps(o.destination);
    if (o.status !== 'approved' || o.contractId !== contract.id || o.subId !== 'bb-tcg-' + GUIDE || !link || !destination || link.hostname !== 'partner.tcgplayer.com' || !/^\/[A-Za-z0-9]{4,64}$/.test(link.pathname) || link.search || !['tcgplayer.com', 'www.tcgplayer.com'].includes(destination.hostname) || !/^\/(?:search\/pokemon(?:\/|$)|product\/\d+(?:\/|$))/.test(destination.pathname)) return null;
    if (p?.status !== 'verified' || !cleanId(p.evidenceId) || !fresh(p.checkedAt, now) || p.contractId !== contract.id || p.mediaPropertyId !== contract.mediaPropertyId || p.guideId !== GUIDE || p.trackingUrl !== o.trackingUrl || p.destination !== o.destination || p.subId !== o.subId) return null;
    return Object.freeze({ href: o.trackingUrl, disclosure: 'Paid link: BlindBoxAI may earn a commission from qualifying purchases.' });
  } catch { return null; }
}
