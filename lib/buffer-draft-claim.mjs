import { createHash } from 'node:crypto';

// Inactive integration component: callers must supply trusted queue data and a
// durable, atomic ledger shared by every publishing entrypoint. No default ledger.
export async function claimNativeDraft({ run, mediaSha, destination, input, ledger, send, verify }) {
  if (!/^rv-[a-f0-9]{16}$/.test(run) || !/^[a-f0-9]{64}$/.test(mediaSha) ||
      typeof destination !== 'string' || !destination.trim() ||
      input?.channelId !== destination || input.saveToDraft !== true ||
      input.needsApproval !== true || input.mode !== 'addToQueue' ||
      input.schedulingType !== 'notification') throw new Error('Unsafe native draft input');
  if (typeof ledger?.claim !== 'function' || typeof ledger?.observe !== 'function' ||
      typeof ledger?.confirm !== 'function' || typeof send !== 'function' ||
      typeof verify !== 'function') throw new Error('Durable draft dependencies required');
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  // Snapshot before awaits, so mutation of caller data cannot change the request.
  const payload = JSON.parse(JSON.stringify(input));
  const key = hash([mediaSha, destination]);
  const identity = hash([run, payload]);
  const claim = await ledger.claim({ key, identity });
  if (claim?.identity !== identity) throw new Error('Draft identity conflict');
  if (claim.acquired !== true) return { state: 'RECONCILIATION_REQUIRED' };
  // The ledger must persist the claim before returning acquired=true. Never retry
  // a create, even after transport failure or process death.
  const response = await send(payload);
  const post = response?.data?.createPost?.post;
  const id = typeof post?.id === 'string' && post.id.trim() ? post.id : null;
  if (id) {
    try {
      await ledger.observe({ key, identity, id });
    } catch {
      // Keep the provider identity available to reconciliation; never retry create.
      throw Object.assign(new Error('Draft receipt checkpoint failed; reconcile without retry'), {
        code: 'DRAFT_CHECKPOINT_FAILED', observedPostId: id,
      });
    }
  }
  if (!id || (Array.isArray(response?.errors) ? response.errors.length > 0 : response?.errors != null) ||
      !['draft', 'needs_approval'].includes(post.status) ||
      post.channelId !== destination || post.text !== payload.text) {
    throw new Error('Ambiguous draft receipt; reconcile without retry');
  }
  // A separate authenticated readback must check exact media, metadata and status.
  if (await verify({ id, input: payload }) !== true) throw new Error('Draft readback failed');
  await ledger.confirm({ key, identity, id });
  return { state: 'AWAITING_OWNER', id, published: false };
}
