import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createNativeContentVerifier, createNativeMediaBudget } from '../lib/buffer-native-proof.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const run = 'rv-0123456789abcdef', mediaSha = 'a'.repeat(64), destination = 'b'.repeat(24), organizationId = 'c'.repeat(24), service = 'youtube';
const videoUrl = 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.mp4';
const candidate = { run, videoUrl, title: 'Guide', vertical: 'pokemon_tcg', sizeBytes: 4, updatedAt: '2026-12-07T00:00:00Z' };
const trackedCta = 'https://www.blindboxai.com/guides/mew-ex-152-vs-158?campaign=bb-' + run + '&source=youtube';
const caption = { title: 'Guide', caption: trackedCta + '\n#ad BlindBoxAI may earn a commission from qualifying purchases.', trackedCta, campaignId: 'bb-' + run, source: service, landing: { qualifies: true } };
const reviewedInput = { channelId: destination, saveToDraft: true, mode: 'addToQueue', schedulingType: 'notification', needsApproval: false, assets: [{ video: { url: videoUrl } }], text: caption.caption, metadata: { youtube: { title: 'Guide', madeForKids: false, isAiGenerated: true } } };
const args = { run, mediaSha, destination, service, organizationId, reviewedInput };
const record = { version: 1, ...args, candidate, issuedAt: '2026-12-07T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z', rightsRef: 'rights/fixture', disclosureRef: 'disclosure/fixture', attributionRef: 'attribution/fixture', labelRef: 'labels/fixture', rightsCleared: true, inVideoDisclosure: true, attributionVerified: true, commercialDisclosureVerified: true, platformLabelsVerified: true, aiGenerated: true };
function envelope(value) { const payload = JSON.stringify(value); return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }; }
function verifier({ proof = envelope(record), queue = candidate, built = caption } = {}) {
  return createNativeContentVerifier({ publicKey, readEvidence: async () => proof, readCandidate: async () => queue, buildCaption: () => built, now: () => Date.parse('2026-12-07T12:00:00Z') });
}

test('exact signed record and current canonical queue/caption pass', async () => {
  assert.equal((await verifier()(args)).platformLabelsVerified, true);
});
test('unsigned, tampered, expired, cross-destination and missing compliance evidence fail', async () => {
  const signed = envelope(record);
  for (const proof of [{}, { ...signed, payload: signed.payload + ' ' }, envelope({ ...record, expiresAt: record.issuedAt }), envelope({ ...record, destination: organizationId }), envelope({ ...record, rightsRef: '' }), envelope({ ...record, inVideoDisclosure: false }), envelope({ ...record, commercialDisclosureVerified: false }), envelope({ ...record, platformLabelsVerified: false })]) await assert.rejects(verifier({ proof })(args));
});
test('changed queue, caption, asset or AI label fails even with signed evidence', async () => {
  await assert.rejects(verifier({ queue: { ...candidate, title: 'Changed' } })(args));
  await assert.rejects(verifier({ built: { ...caption, campaignId: 'wrong' } })(args));
  for (const input of [{ ...reviewedInput, assets: [] }, { ...reviewedInput, dueAt: 'tomorrow' }, { ...reviewedInput, metadata: { youtube: { ...reviewedInput.metadata.youtube, isAiGenerated: false } } }]) {
    await assert.rejects(verifier({ proof: envelope({ ...record, reviewedInput: input }) })({ ...args, reviewedInput: input }));
  }
});
const options = { method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store' };
test('bounded media budget counts fresh reads and refuses fifth before network', async () => {
  let requests = 0;
  const budget = createNativeMediaBudget({ videoUrl, sizeBytes: 4, fetchImpl: async () => { requests++; return new Response('1234'); } });
  for (let i = 0; i < 4; i++) assert.equal(await (await budget.fetchMedia(videoUrl, options)).text(), '1234');
  await assert.rejects(budget.fetchMedia(videoUrl, options));
  assert.equal(requests, 4);
  assert.deepEqual(budget.usage(), { reads: 4, reservedBytes: 16, maxBytes: 16 });
});
test('wrong origin or options, size mismatch and failed reads cannot bypass budget', async () => {
  assert.throws(() => createNativeMediaBudget({ videoUrl: 'https://evil.test/a.mp4', sizeBytes: 4 }));
  const budget = createNativeMediaBudget({ videoUrl, sizeBytes: 4, maxReads: 2, fetchImpl: async () => new Response('12345') });
  await assert.rejects(budget.fetchMedia(videoUrl, { ...options, method: 'POST' }));
  await assert.rejects(budget.fetchMedia(videoUrl + '?changed=1', options));
  assert.equal(budget.usage().reads, 0);
  await assert.rejects((await budget.fetchMedia(videoUrl, options)).text());
  await assert.rejects((await budget.fetchMedia(videoUrl, options)).text());
  await assert.rejects(budget.fetchMedia(videoUrl, options));
  assert.equal(budget.usage().reads, 2);
});
