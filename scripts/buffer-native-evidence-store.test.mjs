import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeEvidenceReader } from '../lib/buffer-native-evidence-store.mjs';
import { BLINDBOXAI_SUPABASE_ORIGIN as url } from '../lib/blindbox-supabase-boundary.mjs';
const selector = { run: 'rv-0123456789abcdef', destination: 'a'.repeat(24) };
const row = { run_id: selector.run, destination_id: selector.destination, reviewer_id: 'reviewer-01', payload: '{"version":1}', signature: 'x'.repeat(86), revoked_at: null };
function fixture(rows = [row], status = 200, expected = selector, { redirected = false, responseUrl } = {}) {
  const calls = [];
  const reader = createNativeEvidenceReader({ url, serviceKey: 'disposable', fetchImpl: async (target, req) => {
    calls.push(target);
    assert.equal(target.origin, url);
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    assert.equal(req.cache, 'no-store');
    assert.equal(req.headers.apikey, 'disposable');
    assert.equal(req.headers.Authorization, 'Bearer disposable');
    assert.equal(target.searchParams.get('run_id'), 'eq.' + expected.run);
    assert.equal(target.searchParams.get('destination_id'), 'eq.' + expected.destination);
    assert.equal(target.searchParams.get('limit'), '2');
    const response = new Response(JSON.stringify(rows), { status });
    Object.defineProperties(response, { url: { value: responseUrl ?? target.href }, redirected: { value: redirected } });
    return response;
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

test('a second valid run and destination bind both requests and returned evidence', async () => {
  const second = { run: 'rv-fedcba9876543210', destination: 'b'.repeat(24) };
  const other = { ...row, run_id: second.run, destination_id: second.destination, reviewer_id: 'reviewer-02', payload: '{"version":2}', signature: 'y'.repeat(86) };
  const { reader, calls } = fixture([other], 200, second);
  assert.deepEqual(await reader.readDecision(second), { reviewerId: other.reviewer_id, payload: other.payload, signature: other.signature, revoked: false });
  assert.deepEqual(await reader.readEvidence(second), { payload: other.payload, signature: other.signature });
  assert.equal(calls.length, 2);
  await assert.rejects(fixture([row], 200, second).reader.readEvidence(second));
});

test('evidence reader rejects redirected or mismatched response origins before trusting rows', async () => {
  for (const response of [
    { redirected: true },
    { responseUrl: 'https://other.supabase.co/rest/v1/buffer_native_review_decisions' },
    { responseUrl: url + '/rest/v1/unrelated' },
  ]) {
    const { reader } = fixture([row], 200, selector, response);
    await assert.rejects(reader.readDecision(selector), /unavailable or invalid/);
    await assert.rejects(reader.readEvidence(selector), /unavailable or invalid/);
  }
});
