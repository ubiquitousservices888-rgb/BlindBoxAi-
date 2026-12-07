import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { claimNativeDraft } from '../lib/buffer-draft-claim.mjs';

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
