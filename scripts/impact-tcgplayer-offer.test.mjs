import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedTcgplayerOffer } from '../lib/impact-tcgplayer-offer.mjs';
const guide = 'mew-ex-152-vs-158';
const now = Date.parse('2026-12-09T12:00:00Z');
const checkedAt = new Date(now).toISOString();
const contract = { brand: 'TCGplayer', status: 'active', id: 'fixture-contract', evidenceId: 'fixture-contract-proof', checkedAt, approvedMediaProperty: 'https://blindboxai.com', mediaPropertyId: 'fixture-site' };
const offer = { guideId: guide, status: 'approved', contractId: contract.id, subId: 'bb-tcg-' + guide, trackingUrl: 'https://partner.tcgplayer.com/FixtureA', destination: 'https://www.tcgplayer.com/search/pokemon/product' };
offer.proof = { ...offer, status: 'verified', evidenceId: 'fixture-link-proof', checkedAt, mediaPropertyId: contract.mediaPropertyId };
const env = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', BLINDBOX_IMPACT_ENABLED: 'true' };
const resolve = (c = contract, offers = [offer], overrides = {}, key = guide) => approvedTcgplayerOffer({ ...env, BLINDBOX_IMPACT_OFFER_REGISTRY: JSON.stringify({ contract: c, offers }), ...overrides }, key, now);
test('returns only the exact approved link and disclosure', () => assert.deepEqual(resolve(), { href: offer.trackingUrl, disclosure: 'Paid link: BlindBoxAI may earn a commission from qualifying purchases.' }));
test('disabled, preview, wrong revision, missing configuration, invalid JSON and wrong guide fail closed', () => {
  for (const x of [{ BLINDBOX_IMPACT_ENABLED: 'false' }, { VERCEL_ENV: 'preview' }, { VERCEL_GIT_COMMIT_REF: 'test' }, { BLINDBOX_IMPACT_OFFER_REGISTRY: undefined }, { BLINDBOX_IMPACT_OFFER_REGISTRY: '{' }]) assert.equal(resolve(contract, [offer], x), null);
  assert.equal(resolve(contract, [offer], {}, 'other-guide'), null);
});
test('inactive, expired, stale, future or wrong-property contract fails closed', () => {
  for (const x of [{ status: 'pending' }, { endsAt: checkedAt }, { checkedAt: '2026-12-07' }, { checkedAt: '2026-12-10' }, { approvedMediaProperty: 'https://other.invalid' }, { evidenceId: '' }]) assert.equal(resolve({ ...contract, ...x }), null);
});
test('missing, ambiguous or mismatched offers fail closed', () => {
  for (const offers of [[], [offer, offer], [null], [{ ...offer, status: 'pending' }], [{ ...offer, contractId: 'other' }], [{ ...offer, subId: 'other' }]]) assert.equal(resolve(contract, offers), null);
});
test('rejects unsafe or noncanonical URLs even when proof repeats them', () => {
  for (const trackingUrl of ['http://partner.tcgplayer.com/FixtureA', 'https://partner.tcgplayer.com.evil.invalid/FixtureA', 'https://user@partner.tcgplayer.com/FixtureA', 'https://partner.tcgplayer.com/FixtureA?x=1', 'https://partner.tcgplayer.com/FixtureA#x', 'https://partner.tcgplayer.com:443/FixtureA']) assert.equal(resolve(contract, [{ ...offer, trackingUrl, proof: { ...offer.proof, trackingUrl } }]), null);
  for (const destination of ['https://www.tcgplayer.com.evil.invalid/product/1', 'https://www.tcgplayer.com/redirect', 'https://www.tcgplayer.com/search/magic/product']) assert.equal(resolve(contract, [{ ...offer, destination, proof: { ...offer.proof, destination } }]), null);
});
test('requires fresh exact proof for each link, destination, contract, guide, property and sub ID', () => {
  for (const x of [null, { status: 'pending' }, { checkedAt: '2026-12-07' }, { checkedAt: '2026-12-10' }, { trackingUrl: 'https://partner.tcgplayer.com/FixtureB' }, { destination: 'https://www.tcgplayer.com/product/1' }, { guideId: 'other' }, { contractId: 'other' }, { subId: 'other' }, { mediaPropertyId: 'other' }, { evidenceId: '' }]) assert.equal(resolve(contract, [{ ...offer, proof: x === null ? null : { ...offer.proof, ...x } }]), null);
});
test('the approved link resolver never calls a network service', () => {
  const previous = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network forbidden'); };
  try { assert.equal(resolve().href, offer.trackingUrl); } finally { globalThis.fetch = previous; }
});
