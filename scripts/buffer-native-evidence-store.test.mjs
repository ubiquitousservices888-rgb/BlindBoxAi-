import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeEvidenceReader } from '../lib/buffer-native-evidence-store.mjs';
import { BLINDBOXAI_SUPABASE_ORIGIN as url } from '../lib/blindbox-supabase-boundary.mjs';
const selector = { run: 'rv-0123456789abcdef', destination: 'a'.repeat(24) };
const row = { run_id: selector.run, destination_id: selector.destination, reviewer_id: 'reviewer-01', payload: '{"version":1}', signature: 'x'.repeat(86), revoked_at: null };
function fixture(rows = [row], status = 200) {
  const calls = [];
  const reader = createNativeEvidenceReader({ url, serviceKey: 'disposable', fetchImpl: async (target, req) => {
    calls.push(target);
    assert.equal(target.origin, url);
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    assert.equal(req.cache, 'no-store');
    assert.equal(req.headers.apikey, 'disposable');
    assert.equal(req.headers.Authorization, 'Bearer disposable');
    assert.equal(target.searchParams.get('run_id'), 'eq.' + selector.run);
    assert.equal(target.searchParams.get('destination_id'), 'eq.' + selector.destination);
    assert.equal(target.searchParams.get('limit'), '2');
    return new Response(JSON.stringify(rows), { status });
  } });
  return { reader, calls };
}
test('exact decision and clearance readers expose no mutation method', async () => {
  const { reader, calls } = fixture();
  assert.deepEqual(Object.keys(reader).sort(), ['readDecision', 'readEvidence']);
  assert.deepEqual(await reader.readDecision(selector), { reviewerId: row.reviewer_id, payload: row.payload, signature: row.signature, revoked: false });
  assert.deepEqual(await reader.readEvidence(selector), { payload: row.payload, signature: row.signature });
  assert.deepEqual(calls.map(x => x.pathname), ['/rest/v1/buffer_native_review_decisions', '/rest/v1/buffer_native_clearances']);
  assert.deepEqual(await fixture([]).reader.readDecision(selector), null);
  assert.deepEqual(await fixture([]).reader.readEvidence(selector), null);
});
test('revoked decisions remain visible as revoked and malformed revocation cannot pass', async () => {
  assert.equal((await fixture([{ ...row, revoked_at: '2026-12-07T12:00:00Z' }]).reader.readDecision(selector)).revoked, true);
  for (const revoked_at of [undefined, '', false, 'not-a-date']) await assert.rejects(fixture([{ ...row, revoked_at }]).reader.readDecision(selector));
});
test('reject cross-project, invalid selectors, ambiguous rows, wrong identity and oversized envelopes', async () => {
  assert.throws(() => createNativeEvidenceReader({ url: 'https://other.supabase.co', serviceKey: 'fixture' }));
  const { reader, calls } = fixture();
  await assert.rejects(reader.readDecision({ ...selector, destination: 'eq.other' }));
  assert.equal(calls.length, 0);
  for (const rows of [[row, row], null, [{ ...row, run_id: 'rv-0000000000000000' }], [{ ...row, destination_id: 'b'.repeat(24) }], [{ ...row, payload: 'x'.repeat(65537) }], [{ ...row, signature: 'bad' }]]) {
    await assert.rejects(fixture(rows).reader.readEvidence(selector));
  }
  await assert.rejects(fixture([row], 403).reader.readDecision(selector));
});
