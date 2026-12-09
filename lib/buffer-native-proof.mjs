import { createPublicKey, verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_AGE = 7 * 86400000;
const ID = /^[a-f0-9]{24}$/;
const SHA = /^[a-f0-9]{64}$/;
const RUN = /^rv-[a-f0-9]{16}$/;
const reference = x => typeof x === 'string' && /^[A-Za-z0-9._:/-]{8,240}$/.test(x);
const fail = () => { throw new Error('Unverified native content evidence'); };
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');

// The signing public key and readers must be supplied by trusted server configuration,
// not a browser or a producer requesting publication. A signature authenticates the
// reviewer record; it is not itself proof that a reviewer inspected the underlying media.
export function createNativeContentVerifier({ publicKey, reviewerKeys, readDecision, readEvidence, readCandidate, buildCaption, now = Date.now }) {
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || !reviewerKeys || ![readDecision, readEvidence, readCandidate, buildCaption, now].every(x => typeof x === 'function')) fail();
  const reviewerMaterial = new Set();
  const reviewers = new Map(Object.entries(reviewerKeys).map(([id, value]) => {
    const reviewer = value?.type === 'public' ? value : createPublicKey(value);
    if (!reference(id) || reviewer.asymmetricKeyType !== 'ed25519' || reviewer.equals(key)) fail();
    const material = reviewer.export({ type: 'spki', format: 'der' }).toString('base64');
    if (reviewerMaterial.has(material)) fail();
    reviewerMaterial.add(material);
    return [id, reviewer];
  }));
  if (!reviewers.size) fail();
  return async ({ run, mediaSha, destination, service, organizationId, reviewedInput } = {}) => {
    if (!RUN.test(run ?? '') || !SHA.test(mediaSha ?? '') || !ID.test(destination ?? '') || !ID.test(organizationId ?? '') || !['youtube', 'tiktok'].includes(service)) fail();
    const envelope = await readEvidence({ run, destination });
    if (typeof envelope?.payload !== 'string' || Buffer.byteLength(envelope.payload) > 65536 ||
        typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature) ||
        !verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature, 'base64url'))) fail();
    const record = JSON.parse(envelope.payload);
    const issued = Date.parse(record?.issuedAt), expires = Date.parse(record?.expiresAt), time = now();
    if (record?.version !== 1 || record.run !== run || record.mediaSha !== mediaSha || record.destination !== destination ||
        record.service !== service || record.organizationId !== organizationId || !Number.isFinite(time) ||
        !Number.isFinite(issued) || !Number.isFinite(expires) || issued > time || expires <= time || expires - issued > MAX_AGE ||
        !reference(record.rightsRef) || !reference(record.disclosureRef) || !reference(record.attributionRef) || !reference(record.labelRef) ||
        record.rightsCleared !== true || record.inVideoDisclosure !== true || record.attributionVerified !== true ||
        record.commercialDisclosureVerified !== true || record.platformLabelsVerified !== true || typeof record.aiGenerated !== 'boolean' ||
        !isDeepStrictEqual(record.reviewedInput, reviewedInput)) fail();
    // An issued envelope is not sufficient: consult the current independent
    // reviewer record and reject revoked, replaced, or forged decisions.
    const checkCurrentDecision = async () => {
      const current = await readDecision({ run, destination });
      const reviewer = reviewers.get(record.reviewerId);
      if (!reviewer || current?.reviewerId !== record.reviewerId || current.revoked !== false ||
          typeof current.payload !== 'string' || Buffer.byteLength(current.payload) > 65536 ||
          typeof current.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(current.signature) ||
          !verify(null, Buffer.from(current.payload), reviewer, Buffer.from(current.signature, 'base64url'))) fail();
      const decision = JSON.parse(current.payload);
      const { issuedAt, ...expected } = record;
      const reviewed = Date.parse(decision.reviewedAt);
      if (decision.decision !== 'approved' || !isDeepStrictEqual(decision, expected) ||
          !Number.isFinite(reviewed) || reviewed > issued || expires - reviewed > MAX_AGE) fail();
    };
    await checkCurrentDecision();
    const candidate = await readCandidate(run);
    if (!candidate || candidate.run !== run || !isDeepStrictEqual(record.candidate, candidate)) fail();
    const caption = buildCaption({ research_run_id: run, video_url: candidate.videoUrl, title: candidate.title, vertical: candidate.vertical }, service);
    const input = reviewedInput;
    const metadata = input?.metadata?.[service];
    if (!caption?.landing?.qualifies || caption.campaignId !== 'bb-' + run || caption.source !== service ||
        input?.text !== caption.caption || !input.text.includes(caption.trackedCta) ||
        input.channelId !== destination || input.saveToDraft !== true || input.mode !== 'addToQueue' ||
        input.schedulingType !== 'notification' || input.needsApproval !== false || input.dueAt != null || input.draftId != null ||
        !isDeepStrictEqual(input.assets, [{ video: { url: candidate.videoUrl } }]) ||
        !exactKeys(input.metadata, [service]) ||
        !exactKeys(metadata, service === 'youtube' ? ['title','categoryId','madeForKids','isAiGenerated'] : ['isAiGenerated']) ||
        metadata.isAiGenerated !== record.aiGenerated ||
        (service === 'youtube' && (metadata.title !== caption.title || typeof metadata.title !== 'string' || !metadata.title.trim() ||
          typeof metadata.categoryId !== 'string' || !/^\d+$/.test(metadata.categoryId) || typeof metadata.madeForKids !== 'boolean'))) fail();
    await checkCurrentDecision();
    if (!isDeepStrictEqual(await readCandidate(run), candidate)) fail();
    if (!Number.isFinite(now()) || now() >= expires) fail();
    return { verified: true, mediaSha, destination, service, organizationId, rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true };
  };
}

// A per-handoff cap, not a provider billing limit. Failed requests consume a slot.
// Fresh SHA checks still read the actual bytes; do not cache an earlier digest.
export function createNativeMediaBudget({ videoUrl, sizeBytes, maxReads = 4, fetchImpl = fetch }) {
  if (typeof videoUrl !== 'string' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_BYTES ||
      !Number.isSafeInteger(maxReads) || maxReads < 1 || maxReads > 4 || typeof fetchImpl !== 'function') throw new Error('Invalid media budget');
  const source = new URL(videoUrl);
  if (source.href !== videoUrl || source.origin !== 'https://lazzdoadoqzrzlarerfx.supabase.co' || source.search || source.hash || source.username || source.password ||
      !/^\/storage\/v1\/object\/public\/blindboxai-review-videos\/media\/review\/[A-Za-z0-9._-]+\.mp4$/i.test(source.pathname)) throw new Error('Invalid media budget source');
  let reads = 0;
  return {
    usage: () => ({ reads, reservedBytes: reads * sizeBytes, maxBytes: maxReads * sizeBytes }),
    fetchMedia: async (url, options) => {
      if (url !== videoUrl || options?.method !== 'GET' || options.redirect !== 'error' || options.credentials !== 'omit' || options.cache !== 'no-store' ||
          options.body != null || reads >= maxReads) throw new Error('Media read budget exceeded or unsafe request');
      reads++;
      const response = await fetchImpl(url, options);
      const length = response.headers.get('content-length');
      if (response.status !== 200 || response.redirected || (response.url && response.url !== videoUrl) || !response.body ||
          (length !== null && length !== String(sizeBytes))) {
        await response.body?.cancel().catch(() => {});
        throw new Error('Media response exceeds approved identity or size');
      }
      let seen = 0;
      const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          seen += chunk.byteLength;
          if (seen > sizeBytes) throw new Error('Media response exceeds approved size');
          controller.enqueue(chunk);
        },
        flush() { if (seen !== sizeBytes) throw new Error('Media response size mismatch'); },
      }));
      return new Response(stream, { status: 200, headers: response.headers });
    },
  };
}
