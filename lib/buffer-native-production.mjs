import { createHash, createPublicKey, verify } from 'node:crypto';
import { BLINDBOXAI_SUPABASE_ORIGIN } from './blindbox-supabase-boundary.mjs';
import { createNativeDraftRuntime } from './buffer-native-handoff.mjs';
import { createLegacyWorkflowQuiescenceVerifier } from './buffer-native-legacy-workflows.mjs';

const controls = [
  'legacyDeploymentsDrained', 'legacyCliCredentialsRevoked', 'legacyWorkflowWritesLocked',
  'legacyEdgeWritesRetired', 'nativeAccountAndOwnerReleaseVerified',
];

export function createProductionRetirementFence({ producer, revision, envelope, publicKey, verifyWorkflows, verifyDeployment, now = Date.now }) {
  return async () => {
    try {
      if (!/^[0-9a-f]{40}$/.test(revision ?? '') || typeof envelope !== 'string' || envelope.length > 8192) return false;
      const { payload, signature } = JSON.parse(envelope);
      const key = createPublicKey(publicKey);
      if (key.asymmetricKeyType !== 'ed25519' || typeof payload !== 'string' ||
          typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature) ||
          !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url'))) return false;
      const proof = JSON.parse(payload);
      const issued = Date.parse(proof.issuedAt);
      const expires = Date.parse(proof.expiresAt);
      if (!Array.isArray(producer) || producer.length !== 6 ||
          !producer.every(value => typeof value === 'string' && value.trim())) return false;
      const binding = createHash('sha256').update(JSON.stringify(producer)).digest('hex');
      const check = () => proof.version === 2 && proof.producerSha256 === binding &&
        proof.bothChannelsRequireApproval === true && proof.ownerOnlyApproval === true &&
        proof.producerCannotScheduleOrPublish === true && proof.revision === revision &&
        issued <= now() && now() < expires && expires - issued <= 86400000 &&
        controls.every(control => proof[control] === true);
      return check() && await verifyWorkflows() === true &&
        await verifyDeployment(revision) === true && check();
    } catch {
      return false;
    }
  };
}

async function verifyDeployedRetirement(revision) {
  const targets = [
    ['https://blindboxai.com/api/health', 'GET'],
    ...['review-video-queue', 'published-video-feed'].map(name =>
      [BLINDBOXAI_SUPABASE_ORIGIN + '/functions/v1/' + name, 'HEAD']),
  ];
  const [health, ...edges] = await Promise.all(targets.map(async ([url, method]) => {
    const response = await fetch(url, {
      method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    if (response.redirected || (response.url && response.url !== url) ||
        !/\bno-store\b/i.test(response.headers.get('Cache-Control') || '')) {
      throw new Error('Retirement endpoint unverified');
    }
    return response;
  }));
  if (health.status !== 200 || edges.some(response => response.status !== 204 ||
      response.headers.get('X-BlindBox-Legacy-Publishing') !== 'retired-v1')) return false;
  const body = await health.json();
  return body?.status === 'ok' && body.app === 'blindboxai' && body.revision === revision;
}

export async function handoffProductionDraft(selector, env = process.env) {
  if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main') {
    throw new Error('Native draft handoff requires production main');
  }
  if (env.BLINDBOX_NATIVE_DRAFTS_ENABLED !== 'true') throw new Error('Native draft activation is disabled');
  const verifyLegacyFence = createProductionRetirementFence({
    producer: [env.BLINDBOX_NATIVE_BUFFER_ORGANIZATION_ID, env.BLINDBOX_NATIVE_YOUTUBE_ID,
      env.BLINDBOX_NATIVE_TIKTOK_ID, env.BLINDBOX_NATIVE_YOUTUBE_CHANNEL,
      env.BLINDBOX_NATIVE_TIKTOK_PROFILE, env.BLINDBOX_NATIVE_BUFFER_TOKEN],
    revision: env.VERCEL_GIT_COMMIT_SHA,
    envelope: env.BLINDBOX_NATIVE_RETIREMENT_PROOF,
    publicKey: env.BLINDBOX_NATIVE_RETIREMENT_PUBLIC_KEY,
    verifyWorkflows: createLegacyWorkflowQuiescenceVerifier({ token: env.BLINDBOX_NATIVE_ACTIONS_READ_TOKEN }),
    verifyDeployment: verifyDeployedRetirement,
  });
  const handoff = await createNativeDraftRuntime({
    url: BLINDBOXAI_SUPABASE_ORIGIN,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    claimApiKey: env.BLINDBOX_NATIVE_CLAIM_API_KEY,
    claimWriterToken: env.BLINDBOX_NATIVE_CLAIM_WRITER_TOKEN,
    token: env.BLINDBOX_NATIVE_BUFFER_TOKEN,
    organizationId: env.BLINDBOX_NATIVE_BUFFER_ORGANIZATION_ID,
    youtube: { id: env.BLINDBOX_NATIVE_YOUTUBE_ID, serviceId: env.BLINDBOX_NATIVE_YOUTUBE_CHANNEL },
    tiktok: { id: env.BLINDBOX_NATIVE_TIKTOK_ID, externalLink: env.BLINDBOX_NATIVE_TIKTOK_PROFILE },
    publicKey: env.BLINDBOX_NATIVE_CLEARANCE_PUBLIC_KEY,
    reviewerKeys: JSON.parse(env.BLINDBOX_NATIVE_REVIEWER_KEYS || '{}'),
    verifyLegacyFence,
  });
  return handoff(selector);
}
