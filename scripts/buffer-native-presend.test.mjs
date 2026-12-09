import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { claimNativeDraft } from '../lib/buffer-draft-claim.mjs';
import { createBufferDraftLedger } from '../lib/buffer-draft-ledger.mjs';

function fixture() {
  const bytes = Buffer.from('disposable exact media');
  const mediaSha = createHash('sha256').update(bytes).digest('hex');
  const run = 'rv-0123456789abcdef', destination = 'youtube-fixture';
  const videoUrl = 'https://fixture.public.blob.vercel-storage.com/media/review/example.mp4';
  const input = { channelId: destination, text: 'Reviewed caption', saveToDraft: true, needsApproval: false, mode: 'addToQueue', schedulingType: 'notification', assets: [{ video: { url: videoUrl } }], metadata: { youtube: { title: 'Approved title', madeForKids: false, isAiGenerated: false } } };
  const events = [];
  let identity;
  const state = { revoked: false, organizationId: 'approved-org' };
  const args = { run, mediaSha, destination, input, reviewedInput: structuredClone(input),
    verifyChannelBinding: async () => { events.push('channel'); return { verified: true, authorized: true, channelId: destination, service: 'youtube', organizationId: state.organizationId }; },
    verifyContentProvenance: async ({ organizationId }) => { events.push('evidence'); return { verified: !state.revoked, mediaSha, destination, service: 'youtube', organizationId, rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true }; },
    fetchMedia: async () => { events.push('media'); return new Response(bytes, { headers: { 'content-type': 'video/mp4' } }); },
    ledger: { claim: async ({ identity: next }) => { events.push('claim'); if (identity) return { identity, acquired: false }; identity = next; return { identity, acquired: true }; }, observe: async () => { events.push('observe'); }, confirm: async () => { events.push('confirm'); } },
    send: async () => { events.push('send'); return { data: { createPost: { post: { id: 'draft-1', status: 'draft', channelId: destination, text: input.text } } } }; },
    verify: async () => { events.push('readback'); return true; },
  };
  return { args, events, state };
}

test('current authorization is rechecked after the durable claim and immediately before send', async () => {
  const { args, events } = fixture();
  assert.deepEqual(await claimNativeDraft(args), { state: 'AWAITING_OWNER', id: 'draft-1', published: false });
  assert.deepEqual(events, ['channel', 'evidence', 'media', 'claim', 'channel', 'evidence', 'send', 'observe', 'readback', 'media', 'confirm']);
});
test('revocation during claim blocks the provider and preserves the claim for reconciliation', async () => {
  const { args, events, state } = fixture();
  const claim = args.ledger.claim;
  args.ledger.claim = async request => { const result = await claim(request); state.revoked = true; return result; };
  await assert.rejects(claimNativeDraft(args), /Unverified video rights/);
  assert.equal(events.includes('send'), false);
  assert.equal(events.includes('confirm'), false);
  state.revoked = false;
  args.ledger.claim = claim;
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(events.includes('send'), false);
});
test('a changed organization during claim fails even when independently valid', async () => {
  const { args, events, state } = fixture();
  const claim = args.ledger.claim;
  args.ledger.claim = async request => { const result = await claim(request); state.organizationId = 'different-org'; return result; };
  await assert.rejects(claimNativeDraft(args), /authorization changed/);
  assert.equal(events.includes('send'), false);
});

function egressFixture() {
  const bytes = Buffer.from('disposable media bytes');
  const mediaSha = createHash('sha256').update(bytes).digest('hex');
  const videoUrl = 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.mp4';
  const destination = 'youtube-fixture', run = 'rv-0123456789abcdef';
  const input = { channelId: destination, text: 'Reviewed caption', saveToDraft: true, needsApproval: false, mode: 'addToQueue', schedulingType: 'notification', assets: [{ video: { url: videoUrl } }] };
  const events = [];
  const rows = new Map();
  // Synthetic credentials for the in-memory test double only; no real key or network.
  const apiKey = 'sb_publishable_disposable';
  const claimWriterToken = ['e30', Buffer.from(JSON.stringify({ role: 'blindboxai_native_claim_writer' })).toString('base64url'), 'fixture'].join('.');
  const lookupKey = ['e30', Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'), 'fixture'].join('.');
  const ledger = createBufferDraftLedger({ url: 'https://lazzdoadoqzrzlarerfx.supabase.co', apiKey, claimWriterToken, lookupKey, fetchImpl: async (target, init) => {
    assert.equal(target.origin, 'https://lazzdoadoqzrzlarerfx.supabase.co');
    assert.equal(target.pathname, '/rest/v1/buffer_native_draft_claims');
    assert.equal(init.headers.Authorization, 'Bearer ' + (init.method === 'GET' ? lookupKey : claimWriterToken));
    assert.equal(init.headers.apikey, init.method === 'GET' ? lookupKey : apiKey);
    const authorization = init.headers['x-blindbox-claim-capability'];
    if (init.method === 'GET') assert.equal(authorization, undefined);
    else assert.match(authorization, /^[a-f0-9]{64}$/);
    assert.equal(init.redirect, 'error');
    events.push(init.method);
    const key = target.searchParams.get('claim_key')?.slice(3);
    if (init.method === 'GET') return Response.json(rows.has(key) ? [rows.get(key)] : []);
    const body = JSON.parse(init.body);
    if (init.method === 'POST') {
      assert.equal(body.capability_hash, createHash('sha256').update(authorization).digest('hex'));
      if (rows.has(body.claim_key)) return Response.json([]);
      const row = { ...body, observed_post_id: null, confirmed: false };
      rows.set(body.claim_key, row);
      return Response.json([row]);
    }
    const row = rows.get(key);
    if (!row || row.capability_hash !== createHash('sha256').update(authorization).digest('hex')) return Response.json([]);
    Object.assign(row, body);
    return Response.json([row]);
  } });
  const args = { run, mediaSha, destination, input, reviewedInput: structuredClone(input), ledger,
    verifyChannelBinding: async () => ({ verified: true, authorized: true, channelId: destination, organizationId: 'test-org', service: 'youtube' }),
    verifyContentProvenance: async () => ({ verified: true, mediaSha, destination, organizationId: 'test-org', service: 'youtube', rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true }),
    fetchMedia: async () => { events.push('media'); return new Response(bytes, { headers: { 'content-type': 'video/mp4' } }); },
    send: async () => { events.push('send'); return { data: { createPost: { post: { id: 'draft_1', status: 'draft', channelId: destination, text: input.text } } } }; },
    verify: async () => true,
  };
  return { args, events, rows };
}

test('persisted claims avoid repeat media egress and provider submissions', async () => {
  const { args, events, rows } = egressFixture();
  assert.equal((await claimNativeDraft(args)).state, 'AWAITING_OWNER');
  assert.equal(rows.size, 1);
  assert.equal(events.filter(e => e === 'media').length, 2);
  const before = events.length;
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED', id: 'draft_1' });
  assert.deepEqual(events.slice(before), ['GET']);
  await assert.rejects(claimNativeDraft({ ...args, run: 'rv-fedcba9876543210' }), /identity conflict/);
  assert.deepEqual(events.slice(before), ['GET', 'GET']);
  assert.equal(events.filter(e => e === 'send').length, 1);
});

test('failed or malformed early lookup cannot fetch media, create a claim or send', async () => {
  for (const bad of [async () => { throw new Error('lookup unavailable'); }, async () => undefined, async () => ({ identity: 'bad' })]) {
    const { args, events, rows } = egressFixture();
    args.ledger.lookup = bad;
    await assert.rejects(claimNativeDraft(args));
    assert.deepEqual(events, []);
    assert.equal(rows.size, 0);
  }
});

test('concurrent empty lookups still require atomic claim and only one send', async () => {
  const { args, events, rows } = egressFixture();
  const lookup = args.ledger.lookup;
  let count = 0, release;
  const barrier = new Promise(resolve => { release = resolve; });
  args.ledger.lookup = async request => {
    const result = await lookup(request);
    if (++count === 2) release();
    await barrier;
    return result;
  };
  const results = await Promise.all([claimNativeDraft(args), claimNativeDraft(args)]);
  assert.deepEqual(results.map(r => r.state).sort(), ['AWAITING_OWNER', 'RECONCILIATION_REQUIRED']);
  assert.equal(rows.size, 1);
  assert.equal(events.filter(e => e === 'POST').length, 2);
  assert.equal(events.filter(e => e === 'send').length, 1);
});
