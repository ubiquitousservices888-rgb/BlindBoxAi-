import test from 'node:test';
import assert from 'node:assert/strict';
import { gumroadClickPayload, gumroadProductId } from '../lib/gumroad-click-attribution.mjs';

const input = {
  href: 'https://ubiquity6.gumroad.com/l/bjfpgf',
  marker: 'true',
  pathname: '/series/hirono-mist-walker',
  search: '?utm_source=youtube&utm_medium=video&utm_campaign=fake_check_launch&utm_content=description&campaign=yt-vid-fake-check-1225&source=youtube',
  trusted: true,
  consent: true,
  vertical: 'bb',
};
const resolve = (overrides = {}) => gumroadClickPayload({ ...input, ...overrides });

test('exact owner product URLs resolve their product IDs', () => {
  assert.equal(gumroadProductId('https://ubiquity6.gumroad.com/l/bjfpgf'), 'bjfpgf');
  assert.equal(gumroadProductId('https://ubiquity6.gumroad.com/l/fxloos'), 'fxloos');
  assert.equal(gumroadProductId('https://gumroad.com/checkout?product=bjfpgf&quantity=1'), 'bjfpgf');
  assert.equal(gumroadProductId('https://ubiquity6.gumroad.com/l/bjfpgf?utm_source=x'), 'bjfpgf');
});

test('trusted consented click yields sanitized payload without the raw href', () => {
  assert.deepEqual(resolve(), {
    destination: 'gumroad_direct',
    product_id: 'bjfpgf',
    path: '/series/hirono-mist-walker',
    vertical: 'bb',
    source: 'youtube',
    campaign: 'yt-vid-fake-check-1225',
    utmSource: 'youtube',
    utmMedium: 'video',
    utmCampaign: 'fake_check_launch',
    utmContent: 'description',
  });
});

test('sports product resolves with sc vertical', () => {
  const payload = resolve({ href: 'https://ubiquity6.gumroad.com/l/fxloos', vertical: 'sc' });
  assert.equal(payload.product_id, 'fxloos');
  assert.equal(payload.vertical, 'sc');
});

test('untagged visit still records a direct click for the exact product', () => {
  assert.deepEqual(resolve({ search: '' }), {
    destination: 'gumroad_direct',
    product_id: 'bjfpgf',
    path: '/series/hirono-mist-walker',
    vertical: 'bb',
    source: 'direct',
    campaign: 'none',
  });
});

test('fails closed without trust, consent, marker, or exact host/path', () => {
  for (const overrides of [
    { trusted: false },
    { consent: false },
    { marker: '' },
    { marker: 'false' },
    { href: 'https://ubiquity6.gumroad.com.evil.invalid/l/bjfpgf' },
    { href: 'http://ubiquity6.gumroad.com/l/bjfpgf' },
    { href: 'https://ubiquity6.gumroad.com/l/' },
    { href: 'https://ubiquity6.gumroad.com/other/bjfpgf' },
    { href: 'https://gumroad.com/l/bjfpgf' },
    { href: 'https://gumroad.com/checkout?quantity=1' },
    { href: '/series/x' },
    { href: '' },
  ]) {
    assert.equal(resolve(overrides), null);
  }
});

test('malformed or duplicated attribution falls back safely', () => {
  const payload = resolve({ search: '?campaign=a&campaign=b&source=you%2Ftube&utm_source=youtube' });
  assert.equal(payload.campaign, 'none');
  assert.equal(payload.source, 'youtube');
  assert.equal(payload.utmSource, 'youtube');
});

test('only allowlisted owner products and unambiguous checkout parameters are accepted', () => {
  for (const href of [
    'https://ubiquity6.gumroad.com/l/other123',
    'https://gumroad.com/checkout?product=other123&quantity=1',
    'https://gumroad.com/checkout?product=bjfpgf&product=fxloos',
    'https://gumroad.com/checkout?product=bjfpgf&product=bjfpgf',
    'https://gumroad.com/checkout?product=bjfpgf&quantity=1&quantity=1',
    'https://gumroad.com/checkout?product=bjfpgf&quantity=2',
    'https://gumroad.com/checkout?product=bjfpgf&unknown=1',
  ]) {
    assert.equal(gumroadProductId(href), null, href);
    assert.equal(resolve({ href }), null, href);
  }
  assert.equal(gumroadProductId('https://gumroad.com/checkout?product=fxloos'), 'fxloos');
  assert.equal(gumroadProductId('https://gumroad.com/checkout?quantity=1&product=fxloos'), 'fxloos');
});

test('reserved source sentinels never mask meaningful UTM or direct attribution', () => {
  for (const sentinel of ['none', 'page', 'site']) {
    const tagged = resolve({ search: `?source=${sentinel}&utm_source=youtube` });
    assert.equal(tagged.source, 'youtube');
    const untagged = resolve({ search: `?source=${sentinel}&utm_source=${sentinel}` });
    assert.equal(untagged.source, 'direct');
    assert.equal(untagged.utmSource, undefined);
  }
});
