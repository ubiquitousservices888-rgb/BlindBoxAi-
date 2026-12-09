import { createPrivateKey, createPublicKey, createHash, sign, verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const RUN = /^rv-[a-f0-9]{16}$/;
const ID = /^[a-f0-9]{24}$/;
const SHA = /^[a-f0-9]{64}$/;
const REF = /^[A-Za-z0-9._:/-]{8,240}$/;
const MAX_AGE = 7 * 86400000;
const deny = () => { throw new Error('Native clearance issuance denied'); };
const fingerprint = key => createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
const pub = key => key?.type === 'public' ? key : createPublicKey(key);
const ref = value => typeof value === 'string' && REF.test(value);
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');

// This authority belongs in an isolated, protected server execution context.
// Only an independently signed reviewer decision can be issued; callers supply
// an exact selector, never permission flags. No provider mutation occurs here.
export function createNativeSigningAuthority({ privateKey, expectedPublicKeySha256, reviewerKeys, readDecision, readCandidate, buildCaption, verifyMedia, now = Date.now }) {
  const key = privateKey?.type === 'private' ? privateKey : createPrivateKey(privateKey);
  const publicKey = createPublicKey(key);
  if (key.asymmetricKeyType !== 'ed25519' || fingerprint(publicKey) !== expectedPublicKeySha256 ||
      !reviewerKeys || ![readDecision, readCandidate, buildCaption, verifyMedia, now].every(x => typeof x === 'function')) deny();
  const reviewerMaterial = new Set();
  const reviewers = new Map(Object.entries(reviewerKeys).map(([id, value]) => {
    const reviewer = pub(value);
    if (!ref(id) || reviewer.asymmetricKeyType !== 'ed25519' || fingerprint(reviewer) === fingerprint(publicKey)) deny();
    const material = reviewer.export({ type: 'spki', format: 'der' }).toString('base64');
    if (reviewerMaterial.has(material)) deny();
    reviewerMaterial.add(material);
    return [id, reviewer];
  }));
  if (!reviewers.size) deny();
  return async function issue({ run, destination } = {}) {
    if (typeof run !== 'string' || !RUN.test(run) || typeof destination !== 'string' || !ID.test(destination)) deny();
    const envelope = await readDecision({ run, destination });
    const reviewer = reviewers.get(envelope?.reviewerId);
    if (!reviewer || envelope.revoked !== false || typeof envelope.payload !== 'string' || Buffer.byteLength(envelope.payload) > 65536 ||
        typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature) ||
        !verify(null, Buffer.from(envelope.payload), reviewer, Buffer.from(envelope.signature, 'base64url'))) deny();
    const decision = JSON.parse(envelope.payload);
    const time = now(), reviewed = Date.parse(decision.reviewedAt), expires = Date.parse(decision.expiresAt);
    if (decision.version !== 1 || decision.decision !== 'approved' || decision.reviewerId !== envelope.reviewerId || decision.run !== run || decision.destination !== destination ||
        !SHA.test(decision.mediaSha ?? '') || !ID.test(decision.organizationId ?? '') || !['youtube', 'tiktok'].includes(decision.service) ||
        !Number.isFinite(time) || !Number.isFinite(reviewed) || !Number.isFinite(expires) || reviewed > time || expires <= time || expires - reviewed > MAX_AGE ||
        ![decision.rightsRef, decision.disclosureRef, decision.attributionRef, decision.labelRef].every(ref) ||
        decision.rightsCleared !== true || decision.inVideoDisclosure !== true || decision.attributionVerified !== true || decision.commercialDisclosureVerified !== true ||
        decision.platformLabelsVerified !== true || typeof decision.aiGenerated !== 'boolean') deny();
    const candidate = await readCandidate(run);
    if (!candidate || candidate.run !== run || !isDeepStrictEqual(candidate, decision.candidate)) deny();
    const input = decision.reviewedInput, service = decision.service;
    const caption = buildCaption({ research_run_id: run, video_url: candidate.videoUrl, title: candidate.title, vertical: candidate.vertical }, service);
    const metadata = input?.metadata?.[service];
    if (!caption?.landing?.qualifies || caption.campaignId !== 'bb-' + run || caption.source !== service || typeof caption.trackedCta !== 'string' ||
        input?.text !== caption.caption || !input.text.includes(caption.trackedCta) || input.channelId !== destination ||
        input.saveToDraft !== true || input.mode !== 'addToQueue' || input.schedulingType !== 'notification' || input.needsApproval !== false ||
        input.dueAt != null || input.draftId != null || !isDeepStrictEqual(input.assets, [{ video: { url: candidate.videoUrl } }]) ||
        !exactKeys(input.metadata, [service]) ||
        !exactKeys(metadata, service === 'youtube' ? ['title','categoryId','madeForKids','isAiGenerated'] : ['isAiGenerated']) ||
        metadata.isAiGenerated !== decision.aiGenerated ||
        (service === 'youtube' && (metadata.title !== caption.title || typeof metadata.title !== 'string' || !metadata.title.trim() ||
          typeof metadata.categoryId !== 'string' || !/^\d+$/.test(metadata.categoryId) || typeof metadata.madeForKids !== 'boolean'))) deny();
    const proof = await verifyMedia({ sourceUrl: candidate.videoUrl, expectedSha256: decision.mediaSha });
    if (proof?.sha256 !== decision.mediaSha || proof.sizeBytes !== candidate.sizeBytes) deny();
    // Re-read both records after hashing. A revoked decision or changed queue
    // cannot be released using stale evidence observed before an await.
    const current = await readDecision({ run, destination });
    if (!isDeepStrictEqual(current, envelope) || !isDeepStrictEqual(await readCandidate(run), candidate)) deny();
    const issued = now();
    if (!Number.isFinite(issued) || issued < time || issued >= expires) deny();
    const payload = JSON.stringify({ ...decision, issuedAt: new Date(issued).toISOString() });
    if (Buffer.byteLength(payload) > 65536) deny();
    return { payload, signature: sign(null, Buffer.from(payload), key).toString('base64url') };
  };
}
