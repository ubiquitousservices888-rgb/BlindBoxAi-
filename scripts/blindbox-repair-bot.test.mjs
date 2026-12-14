import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { diagnoseEpn, scanRoot } from './blindbox-repair-bot.mjs';

import { figureHasUnreviewedIdentity as invalidIdentity } from '../lib/epn-figure-guard.mjs';
const evaluateEligibility = ({ figures: [f] }) => ({ eligible: f.needsReview === false && !invalidIdentity(f) && !/placeholder/i.test(f.evidence) });
function resolveTarget({ requestUrl }) {
  const campaign = process.env.NEXT_PUBLIC_EPN_CAMPID;
  if (!/^\d{7,12}$/.test(campaign || '')) return { status: 503, target: null, reason: 'epn-tracking-unavailable' };
  const params = new URL(requestUrl).searchParams;
  if (params.get('figure') !== 'Reviewed Figure') return { status: 409, target: null, reason: 'figure-needs-review' };
  const customId = 'bb1sfixtureceqafixturexyoutube';
  const target = new URL('https://www.ebay.com/sch/i.html');
  target.search = new URLSearchParams({ _nkw: 'Fixture Collection Reviewed Figure', campid: campaign, customid: customId });
  if (params.get('kind') === 'sold') { target.searchParams.set('LH_Sold', '1'); target.searchParams.set('LH_Complete', '1'); }
  return { status: 302, target: target.href, customId };
}
const fixture = { resolveTarget, evaluateEligibility, invalidIdentity };

test('diagnostic fixture: correct behavior passes and restores environment', () => {
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  const report = diagnoseEpn(fixture);
  assert.equal(report.failed, 0);
  assert.equal(report.passed, 4);
  assert.equal(process.env.NEXT_PUBLIC_EPN_CAMPID, prior);
  assert.match(report.limitations[0], /HEAD/);
});
test('diagnostic fixture: fail-open, broken tracking and thrown exceptions are rejected', () => {
  const report = diagnoseEpn({ ...fixture, resolveTarget: () => ({ status: 302, target: 'https://www.ebay.com' }), evaluateEligibility: () => ({ eligible: true }) });
  assert.equal(report.failed, 4);
  assert.equal(diagnoseEpn({ ...fixture, resolveTarget: () => { throw Error('fixture'); } }).failed, 3);
});
test('diagnostic fixture: placeholder inventory uses shared predicate across catalogs', () => {
  const report = diagnoseEpn({ ...fixture, catalog: [
    { path: 'a.json', data: { figures: [{ name: 'ADD_FIGURE' }, { name: 'INSERT_FIGURE' }, { name: 'REPLACE_FIGURE' }, { name: 'YOUR_FIGURE' }, { name: 'Real' }] } },
    { path: 'b.json', data: { figures: [{ name: 'placeholder' }, { name: 'example.com' }, { name: '' }] } },
  ] });
  assert.deepEqual(report.placeholders.map(f => f.figure), ['ADD_FIGURE', 'INSERT_FIGURE', 'REPLACE_FIGURE', 'YOUR_FIGURE', 'placeholder', 'example.com', '']);
});
test('actual checkout resolver and catalog satisfy behavioral diagnostic', async () => {
  const report = await scanRoot(fileURLToPath(new URL('../', import.meta.url)));
  assert.equal(report.failed, 0, JSON.stringify(report.checks));
  assert.equal(report.passed, 4);
});
