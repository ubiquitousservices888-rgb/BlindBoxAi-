import { isDeepStrictEqual } from 'node:util';

const RUN = /^rv-[a-f0-9]{16}$/;
const ID = /^[a-f0-9]{24}$/;
const SHA = /^[a-f0-9]{64}$/;

// Server-only composition boundary. No route, timer, owner approval or provider
// credentials are created here. The deployment must supply an independently
// verified legacy-retirement fence; a browser cannot supply approval flags.
export function createNativeHandoffCoordinator({ youtubeId, tiktokId, organizationId, readCandidate, readEvidence, verifyChannelBinding, verifyContentProvenance, ledger, transport, createMediaBudget, claimDraft, verifyLegacyFence }) {
  if (![youtubeId,tiktokId,organizationId].every(id => typeof id === 'string' && ID.test(id)) || youtubeId === tiktokId || ![readCandidate,readEvidence,verifyChannelBinding,verifyContentProvenance,createMediaBudget,claimDraft,verifyLegacyFence,transport?.validate,transport?.send,transport?.verify,ledger?.claim,ledger?.observe,ledger?.confirm].every(fn => typeof fn === 'function')) throw new Error('Trusted native handoff dependencies required');
  const destinations = Object.freeze({ youtube: youtubeId, tiktok: tiktokId });
  const assertFence = async () => { if (await verifyLegacyFence() !== true) throw new Error('Legacy publisher retirement not verified'); };
  return async function handoff(selector) {
    if (!selector || Object.keys(selector).sort().join(',') !== 'run,service' || typeof selector.run !== 'string' || !RUN.test(selector.run) || typeof selector.service !== 'string' || !Object.hasOwn(destinations, selector.service)) throw new Error('Exact native run and primary service required');
    const { run, service } = selector;
    const destination = destinations[service];
    await assertFence();
    const candidate = await readCandidate(run);
    const evidence = await readEvidence({ run, destination });
    if (!candidate || candidate.run !== run || typeof evidence?.payload !== 'string' || Buffer.byteLength(evidence.payload) > 65536) throw new Error('Trusted native evidence missing');
    // Untrusted until the existing cryptographic verifier checks the envelope.
    const record = JSON.parse(evidence.payload);
    const reviewedInput = record?.reviewedInput;
    if (record?.run !== run || record.destination !== destination || record.service !== service || record.organizationId !== organizationId || typeof record.mediaSha !== 'string' || !SHA.test(record.mediaSha) || !isDeepStrictEqual(record.candidate, candidate) || reviewedInput?.channelId !== destination || reviewedInput.needsApproval !== false || reviewedInput.assets?.[0]?.video?.url !== candidate.videoUrl) throw new Error('Native evidence selector or manual draft mismatch');
    const assertBinding = async () => {
      const binding = await verifyChannelBinding({ destination, channelId: destination });
      if (binding?.verified !== true || binding.authorized !== true || binding.channelId !== destination || binding.organizationId !== organizationId || binding.service !== service) throw new Error('Native destination binding changed');
      return binding;
    };
    const input = structuredClone(reviewedInput);
    // Validate the provider contract before a persistent claim can be consumed.
    if (transport.validate(input) !== true) throw new Error('Native draft preflight failed');
    const budget = createMediaBudget({ videoUrl: candidate.videoUrl, sizeBytes: candidate.sizeBytes, maxReads: 2 });
    return claimDraft({ run, destination, mediaSha: record.mediaSha, vertical: candidate.vertical, input, reviewedInput, ledger, fetchMedia: budget.fetchMedia,
      verifyChannelBinding: async args => {
        await assertFence();
        if (args?.destination !== destination || args.channelId !== destination) throw new Error('Native destination binding changed');
        return assertBinding();
      },
      verifyContentProvenance,
      send: async payload => {
        await assertFence();
        // The fence may have awaited I/O; recheck current signed evidence before sending.
        const proof = await verifyContentProvenance({ run, mediaSha: record.mediaSha, destination, service, organizationId, reviewedInput: structuredClone(reviewedInput) });
        if (proof?.verified !== true || proof.mediaSha !== record.mediaSha || proof.destination !== destination || proof.service !== service || proof.organizationId !== organizationId || proof.rightsCleared !== true || proof.attributionVerified !== true || proof.disclosuresVerified !== true || proof.platformLabelsVerified !== true) throw new Error('Native send authorization changed');
        // Revalidate the pinned destination, then check retirement immediately before send.
        await assertBinding();
        await assertFence();
        return transport.send(payload);
      },
      verify: transport.verify,
    });
  };
}

// Assemble the existing real components. The caller must remain in a trusted
// server context; a production entrypoint and its retirement fence are separate
// deployment gates. Manual notification drafts only until plan rights are proven.
export async function createNativeDraftRuntime({ url, serviceKey, claimApiKey, claimWriterToken, token, organizationId, youtube, tiktok, publicKey, reviewerKeys, verifyLegacyFence, fetchImpl = fetch }) {
  if (typeof serviceKey !== 'string' || !serviceKey.trim() || typeof claimApiKey !== 'string' || !claimApiKey.trim() ||
      typeof claimWriterToken !== 'string' || !claimWriterToken.trim() || serviceKey === claimWriterToken ||
      serviceKey === claimApiKey || claimApiKey === claimWriterToken) throw new Error('Separate native claim-writer credentials required');
  const [{ createNativeQueueReader }, { createNativeEvidenceReader }, { createNativeBufferChannelVerifier }, { createNativeContentVerifier, createNativeMediaBudget }, { createBufferDraftLedger }, { createNativeDraftTransport }, { claimNativeDraft }, { buildReviewCaption }] = await Promise.all([
    import('./buffer-native-queue-reader.mjs'), import('./buffer-native-evidence-store.mjs'), import('./buffer-native-channel-binding.mjs'), import('./buffer-native-proof.mjs'), import('./buffer-draft-ledger.mjs'), import('./buffer-native-draft-transport.mjs'), import('./buffer-draft-claim.mjs'), import('./review-caption.mjs'),
  ]);
  const readCandidate = createNativeQueueReader({ url, serviceKey, fetchImpl });
  const { readDecision, readEvidence } = createNativeEvidenceReader({ url, serviceKey, fetchImpl });
  return createNativeHandoffCoordinator({ youtubeId: youtube?.id, tiktokId: tiktok?.id, organizationId, readCandidate, readEvidence, verifyLegacyFence,
    verifyChannelBinding: createNativeBufferChannelVerifier({ token, organizationId, youtube, tiktok, fetchImpl }),
    verifyContentProvenance: createNativeContentVerifier({ publicKey, reviewerKeys, readDecision, readEvidence, readCandidate, buildCaption: buildReviewCaption }),
    ledger: createBufferDraftLedger({ url, apiKey: claimApiKey, claimWriterToken, lookupKey: serviceKey, fetchImpl }),
    transport: createNativeDraftTransport({ token, youtubeId: youtube?.id, tiktokId: tiktok?.id, fetchImpl }),
    createMediaBudget: args => createNativeMediaBudget({ ...args, fetchImpl }), claimDraft: claimNativeDraft,
  });
}
