import test from 'node:test';
import assert from 'node:assert/strict';
import { tcgplayerClickPayload } from '../lib/tcgplayer-click-attribution.mjs';

const input = { href: 'https://partner.tcgplayer.com/FixtureA', marker: 'mew-ex-152-vs-158', pathname: '/guides/mew-ex-152-vs-158', trusted: true, consent: true };
const resolve = (search, overrides = {}) => tcgplayerClickPayload({ ...input, search, ...overrides });
const base = { destination: 'tcgplayer_affiliate', path: input.pathname, vertical: 'tc' };

test('preserves exact normalized video attribution without exposing the paid URL', () => {
  for (const source of ['youtube', 'tiktok']) {
    assert.deepEqual(resolve('?campaign=BB-RV-123&source=' + source), { ...base, campaign: 'bb-rv-123', source });
  }
});
test('untagged, ambiguous and malformed dimensions fall back to the guide', () => {
  for (const search of ['', '?campaign=bb-rv-1', '?source=youtube', '?campaign=a&campaign=b&source=youtube', '?campaign=a&source=youtube&source=tiktok', '?campaign=a&source=site', '?campaign=a%40b&source=youtube', '?campaign=a&source=you%2Ftube']) {
    assert.deepEqual(resolve(search), { ...base, campaign: 'none', source: 'mew_30th_guide' });
  }
});
test('requires a trusted consented click on the specific marked guide link', () => {
  for (const overrides of [{ trusted: false }, { consent: false }, { marker: '' }, { pathname: '/other' }, { href: 'https://partner.tcgplayer.com.evil.invalid/FixtureA' }, { href: input.href + '?campaign=x' }, { href: input.href + '#x' }, { href: 'http://partner.tcgplayer.com/FixtureA' }]) {
    assert.equal(resolve('?campaign=a&source=youtube', overrides), null);
  }
});
