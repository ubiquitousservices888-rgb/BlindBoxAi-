import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertReviewSourceSha256 } from './review-source-identity.mjs';
import { resolvePublicVideoTitle } from './public-video-title.mjs';

// Inactive integration component: callers must supply the immutable reviewed
// queue input and its verified media hash, not data from a browser request.
// The durable atomic ledger is shared by every publishing entrypoint.
export async function claimNativeDraft({ run, mediaSha, destination, input, reviewedInput, vertical = 'other_collectible', ledger, send, verify, fetchMedia, verifyChannelBinding, verifyContentProvenance }) {
  if (typeof run !== 'string' || !/^rv-[a-f0-9]{16}$/.test(run) ||
      typeof mediaSha !== 'string' || !/^[a-f0-9]{64}$/.test(mediaSha) ||
      typeof vertical !== 'string' || !vertical.trim() ||
      typeof destination !== 'string' || !destination.trim() ||
      input?.channelId !== destination || input.saveToDraft !== true ||
      typeof input.needsApproval !== 'boolean' || input.mode !== 'addToQueue' ||
      input.schedulingType !== 'notification') throw new Error('Unsafe native draft input');
  if (typeof ledger?.claim !== 'function' || typeof ledger?.observe !== 'function' ||
      typeof ledger?.confirm !== 'function' || typeof send !== 'function' ||
      typeof verify !== 'function' || typeof fetchMedia !== 'function') throw new Error('Durable draft dependencies required');
  if (!reviewedInput || typeof reviewedInput !== 'object' || Array.isArray(reviewedInput)) throw new Error('Immutable reviewed input required');
  // Mandatory trusted server-side read-only verifiers. Neither reviewedInput nor
  // a matching caller-supplied destination is proof of channel authority or rights.
  if (typeof verifyChannelBinding !== 'function' || typeof verifyContentProvenance !== 'function') {
    throw new Error('Trusted channel binding and content provenance verifiers required');
  }
  const hash = value => createHash('sha256').update(JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest('hex');
  // Snapshot both records before awaits. Only the canonical public-title projection
  // may differ from the immutable reviewed input; all other metadata stays exact.
  const payload = JSON.parse(JSON.stringify(input));
  const reviewed = JSON.parse(JSON.stringify(reviewedInput));
  const projected = structuredClone(reviewed);
  if (projected.metadata?.youtube) {
    if (typeof projected.metadata.youtube.title !== 'string' || !projected.metadata.youtube.title.trim()) {
      throw new Error('Immutable reviewed input requires a YouTube title');
    }
    projected.metadata.youtube.title = resolvePublicVideoTitle(projected.metadata.youtube.title, { vertical, researchRunId: run });
  }
  if (!isDeepStrictEqual(payload, projected)) throw new Error('Draft payload does not match immutable reviewed input');
  const asset = payload.assets?.[0];
  if (!Array.isArray(payload.assets) || payload.assets.length !== 1 || !asset ||
      Object.keys(asset).length !== 1 || !asset.video || Object.keys(asset.video).length !== 1 ||
      typeof asset.video.url !== 'string') throw new Error('Draft requires exactly one reviewed video asset');
  // Buffer owners without collaborator-approval permission must save an ordinary
  // draft. The manual-release path MUST NOT be treated as scheduled or approved.
  const expectedStatus = payload.needsApproval ? 'needs_approval' : 'draft';
  if (payload.dueAt != null || payload.draftId != null) throw new Error('Draft cannot carry a schedule or published-post reference');
  const mediaUrl = asset.video.url;
  const key = hash([mediaSha, destination]);
  const identity = hash([run, mediaSha, destination, vertical, reviewed]);
  const verifySource = () => assertReviewSourceSha256({ sourceUrl: mediaUrl, expectedSha256: mediaSha, fetchImpl: fetchMedia });
  // Fail closed before media fetch, durable claim or provider submission.
  // Verifiers must consult trusted server-side records, never untrusted request fields.
  const verifyAuthorization = async () => {
    const binding = await verifyChannelBinding({ destination, channelId: payload.channelId });
    if (!binding || binding.verified !== true || binding.authorized !== true ||
        binding.channelId !== destination || typeof binding.organizationId !== 'string' ||
        !binding.organizationId.trim() || !['youtube', 'tiktok'].includes(binding.service)) {
      throw new Error('Unauthorized Buffer channel binding');
    }
    const provenance = await verifyContentProvenance({
      run, mediaSha, destination, service: binding.service, organizationId: binding.organizationId,
      reviewedInput: structuredClone(reviewed),
    });
    if (!provenance || provenance.verified !== true || provenance.mediaSha !== mediaSha ||
        provenance.destination !== destination || provenance.service !== binding.service ||
        provenance.organizationId !== binding.organizationId ||
        provenance.rightsCleared !== true || provenance.attributionVerified !== true ||
        provenance.disclosuresVerified !== true || provenance.platformLabelsVerified !== true) {
      throw new Error('Unverified video rights, attribution or disclosures');
    }
    return { service: binding.service, organizationId: binding.organizationId };
  };
  const binding = await verifyAuthorization();
  const reconciliation = id => ({ state: 'RECONCILIATION_REQUIRED',
    ...(typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id) ? { id } : {}) });
  // Existing claims are quarantined without another full media download. This
  // read-only optimization never replaces the atomic claim after verification.
  if (typeof ledger.lookup === 'function') {
    const existing = await ledger.lookup({ key, identity });
    if (existing !== null) {
      if (existing?.identity !== identity) throw new Error('Draft identity conflict');
      return reconciliation(existing.id);
    }
  }
  // Verify actual bytes, not a digest embedded in a URL. A bad asset must not burn a claim.
  await verifySource();
  const claim = await ledger.claim({ key, identity });
  if (claim?.identity !== identity) throw new Error('Draft identity conflict');
  if (claim.acquired !== true) return reconciliation(claim.id);
  // Keep the acquisition capability local to this invocation; never expose it in the result.
  const receiptAuthority = claim.authorization === undefined ? {} : { authorization: claim.authorization };
  // The ledger must persist the claim before returning acquired=true. Never retry
  // a create, even after transport failure or process death.
  // The claim and media fetch can take time. Check the current channel and
  // evidence again as the last awaited action before the provider request.
  // A denied claim remains quarantined; never reset it or automatically retry.
  if (!isDeepStrictEqual(await verifyAuthorization(), binding)) throw new Error('Native draft authorization changed');
  const response = await send(structuredClone(payload));
  const post = response?.data?.createPost?.post;
  const id = typeof post?.id === 'string' && post.id.trim() ? post.id : null;
  if (id) {
    try {
      await ledger.observe({ key, identity, id, ...receiptAuthority });
    } catch {
      // Keep the provider identity available to reconciliation; never retry create.
      throw Object.assign(new Error('Draft receipt checkpoint failed; reconcile without retry'), {
        code: 'DRAFT_CHECKPOINT_FAILED', observedPostId: id,
      });
    }
  }
  if (!id || (Array.isArray(response?.errors) ? response.errors.length > 0 : response?.errors != null) ||
      post.status !== expectedStatus ||
      post.channelId !== destination || post.text !== payload.text) {
    throw new Error('Ambiguous draft receipt; reconcile without retry');
  }
  // A separate authenticated readback must check exact media, metadata and status.
  if (await verify({ id, input: structuredClone(payload), mediaSha, mediaUrl, expectedStatus }) !== true) throw new Error('Draft readback failed');
  // Recheck without a cache after authenticated readback. A changed source leaves
  // the observed provider ID quarantined for reconciliation, never another create.
  await verifySource();
  await ledger.confirm({ key, identity, id, ...receiptAuthority });
  return { state: 'AWAITING_OWNER', id, published: false };
}
