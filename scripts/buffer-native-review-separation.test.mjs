import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createNativeSigningAuthority } from '../lib/buffer-native-authority.mjs';
import { createNativeContentVerifier } from '../lib/buffer-native-proof.mjs';

function fixture(needsApproval = false) {
  const issuer = generateKeyPairSync('ed25519');
  const reviewer = generateKeyPairSync('ed25519');
  const other = generateKeyPairSync('ed25519');
  const reviewerId = 'reviewer-01', run = 'rv-0123456789abcdef', destination = 'a'.repeat(24), organizationId = 'b'.repeat(24), mediaSha = 'c'.repeat(64), service = 'youtube';
  const candidate = { run, videoUrl: 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.mp4', title: 'Guide', vertical: 'pokemon_tcg', sizeBytes: 4 };
  const trackedCta = 'https://www.blindboxai.com/guides/test?campaign=bb-' + run + '&source=youtube';
  const caption = { caption: trackedCta + '\n#ad BlindBoxAI may earn a commission from qualifying purchases.', trackedCta, title: 'Guide', campaignId: 'bb-' + run, source: service, landing: { qualifies: true } };
  const reviewedInput = { channelId: destination, text: caption.caption, saveToDraft: true, needsApproval, mode: 'addToQueue', schedulingType: 'notification', assets: [{ video: { url: candidate.videoUrl } }], metadata: { youtube: { title: 'Guide', categoryId: '27', madeForKids: false, isAiGenerated: false } } };
  const args = { run, destination, organizationId, mediaSha, service, reviewedInput };
  const decision = { version: 1, decision: 'approved', reviewerId, ...args, candidate, reviewedAt: '2026-12-07T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z', rightsRef: 'rights/fixture', disclosureRef: 'disclosure/fixture', attributionRef: 'attribution/fixture', labelRef: 'labels/fixture', rightsCleared: true, inVideoDisclosure: true, attributionVerified: true, commercialDisclosureVerified: true, platformLabelsVerified: true, aiGenerated: false };
  const signed = (value, key) => { const payload = JSON.stringify(value); return { payload, signature: sign(null, Buffer.from(payload), key).toString('base64url') }; };
  const envelope = { reviewerId, revoked: false, ...signed(decision, reviewer.privateKey) };
  const evidence = signed({ ...decision, issuedAt: '2026-12-07T12:00:00Z' }, issuer.privateKey);
  const shared = { reviewerKeys: { [reviewerId]: reviewer.publicKey, 'reviewer-02': other.publicKey }, readDecision: async () => envelope, readCandidate: async () => structuredClone(candidate), buildCaption: () => caption, now: () => Date.parse('2026-12-07T12:00:00Z') };
  return { args, selector: { run, destination }, candidate, reviewer, envelope,
    issuerConfig: { ...shared, privateKey: issuer.privateKey, expectedPublicKeySha256: createHash('sha256').update(issuer.publicKey.export({ type: 'spki', format: 'der' })).digest('hex'), verifyMedia: async () => ({ sha256: mediaSha, sizeBytes: 4 }) },
    verifierConfig: { ...shared, publicKey: issuer.publicKey, readEvidence: async () => evidence } };
}

test('distinct reviewer keys still permit valid manual draft clearance', async () => {
  const f = fixture();
  const clearance = await createNativeSigningAuthority(f.issuerConfig)(f.selector);
  assert.equal((await createNativeContentVerifier({ ...f.verifierConfig, readEvidence: async () => clearance })(f.args)).verified, true);
});
test('same reviewer key under two IDs is rejected by issuer and verifier', () => {
  const f = fixture();
  const reviewerKeys = { 'reviewer-01': f.reviewer.publicKey, 'reviewer-02': f.reviewer.publicKey.export({ type: 'spki', format: 'pem' }) };
  assert.throws(() => createNativeSigningAuthority({ ...f.issuerConfig, reviewerKeys }), /denied/);
  assert.throws(() => createNativeContentVerifier({ ...f.verifierConfig, reviewerKeys }), /Unverified/);
});
test('unsupported collaborator approval mode cannot issue or verify a clearance', async () => {
  const f = fixture(true);
  await assert.rejects(createNativeSigningAuthority(f.issuerConfig)(f.selector), /denied/);
  await assert.rejects(createNativeContentVerifier(f.verifierConfig)(f.args), /Unverified/);
});
test('candidate altered during the final reviewer decision lookup is rejected', async () => {
  const f = fixture(); let decisions = 0, changed = false;
  const verify = createNativeContentVerifier({ ...f.verifierConfig, readDecision: async () => { changed = ++decisions === 2; return f.envelope; }, readCandidate: async () => ({ ...f.candidate, ...(changed ? { title: 'Changed' } : {}) }) });
  await assert.rejects(verify(f.args), /Unverified/);
});
