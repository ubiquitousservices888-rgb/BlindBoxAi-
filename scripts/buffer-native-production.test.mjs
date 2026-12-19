import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createProductionRetirementFence, handoffProductionDraft } from '../lib/buffer-native-production.mjs';
import { collectPaginatedRows, REVIEW_QUEUE_OVERFLOW_ERROR } from '../supabase/functions/_shared/review-queue-pagination.mjs';
import { buildReviewCaption } from '../lib/review-caption.mjs';
import { POST as nativeDraft } from '../app/api/owner/native-buffer-draft/route.js';
import { POST as retiredApproval } from '../app/api/owner/approve-review/route.js';
import { POST as retiredBlueVerify } from '../app/api/owner/blue-live-verify/route.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const revision = 'a'.repeat(40);
const now = Date.parse('2026-12-09T12:00:00Z');
const producer = ['org','youtube','tiktok','youtube-channel','tiktok-profile','test-token'];
const proof = {
  producerSha256: createHash('sha256').update(JSON.stringify(producer)).digest('hex'),
  bothChannelsRequireApproval: true, ownerOnlyApproval: true, producerCannotScheduleOrPublish: true,
  version: 2, revision, issuedAt: '2026-12-09T11:00:00Z', expiresAt: '2026-12-09T13:00:00Z',
  legacyDeploymentsDrained: true, legacyCliCredentialsRevoked: true, legacyWorkflowWritesLocked: true,
  legacyEdgeWritesRetired: true, nativeAccountAndOwnerReleaseVerified: true,
};
function envelope(overrides) {
  const payload = JSON.stringify({ ...proof, ...overrides });
  return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') });
}
const fence = overrides => createProductionRetirementFence({
  producer, revision, envelope: envelope(), publicKey: publicKey.export({type: 'spki', format: 'pem'}),
  now: () => now, verifyWorkflows: async () => true, verifyDeployment: async () => true, ...overrides,
});

test('native writer requires signed retirement of each legacy surface and verified native owner release', async () => {
  assert.equal(await fence()(), true);
  assert.equal(await fence({ envelope: envelope({ version: 1 }) })(), false);
  for (const index of producer.keys()) {
    const changed = [...producer];
    changed[index] += '-changed';
    assert.equal(await fence({ producer: changed })(), false);
  }
  for (const control of Object.keys(proof).filter(key => proof[key] === true)) {
    assert.equal(await fence({ envelope: envelope({ [control]: false }) })(), false);
  }
  assert.equal(await fence({ envelope: envelope({ revision: 'b'.repeat(40) }) })(), false);
  assert.equal(await fence({ envelope: envelope({ expiresAt: '2026-12-12T00:00:00Z' }) })(), false);
  assert.equal(await fence({ envelope: envelope().replace(revision, 'b'.repeat(40)) })(), false);
  assert.equal(await fence({ verifyWorkflows: async () => false })(), false);
  assert.equal(await fence({ verifyDeployment: async () => false })(), false);
  let clock = now;
  assert.equal(await fence({
    now: () => clock,
    verifyWorkflows: async () => { clock += 7200000; return true; },
  })(), false);
});

test('preview deployments and retired owner routes cannot dispatch', async () => {
  await assert.rejects(handoffProductionDraft({}, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }), /production main/);
  await assert.rejects(handoffProductionDraft({}, { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }), /activation is disabled/);
  assert.equal(retiredApproval().status, 410);
  assert.equal(retiredBlueVerify().status, 410);
});

test('legacy CLI entry points fail even with previous publication opt-ins', () => {
  for (const args of [
    ['scripts/publish-approved-review-queue.mjs'],
    ['scripts/publish-reviewed-upload.mjs'],
    ['scripts/video-pipeline.mjs', 'publish'],
    ['scripts/daily-product-pipeline.mjs', 'publish'],
  ]) {
    const result = spawnSync(process.execPath, args, {
      cwd: new URL('..', import.meta.url), encoding: 'utf8',
      env: { DRY_RUN: 'false', ALLOW_MANUAL_VIDEO_PUBLISH: 'true' },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Legacy (?:video|Buffer image) publishing retired/);
  }
});

test('owner route reaches the existing production runtime and confirms one draft with attributed caption', async t => {
  const reviewer = generateKeyPairSync('ed25519');
  const clearance = generateKeyPairSync('ed25519');
  const pem = key => key.export({ type: 'spki', format: 'pem' });
  const digest = value => createHash('sha256').update(value).digest('hex');
  const signed = (record, key) => {
    const payload = JSON.stringify(record);
    return { payload, signature: sign(null, Buffer.from(payload), key).toString('base64url') };
  };
  const media = 'fixture media bytes';
  const videoUrl = 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/1790216466129-3143.mp4';
  const run = 'rv-' + digest(videoUrl).slice(0, 16);
  const destination = 'b'.repeat(24), organizationId = 'c'.repeat(24), tiktokId = 'd'.repeat(24);
  const serviceId = 'UC' + 'A'.repeat(22);
  const reviewerId = 'reviewer-01';
  const issuedAt = new Date(Date.now() - 1000).toISOString();
  const expiresAt = new Date(Date.now() + 300000).toISOString();
  const proofRow = { run_id: run, destination_id: destination };
  const candidate = {
    run, videoUrl, title: "Pokémon Card Rarity: Don't Mistake Common for Rare",
    vertical: 'pokemon_tcg', sizeBytes: media.length, updatedAt: issuedAt,
    durationSeconds: 10, width: 720, height: 1280,
  };
  const row = {
    research_run_id: run, video_url: videoUrl, title: candidate.title, vertical: candidate.vertical,
    size_bytes: candidate.sizeBytes, duration_seconds: 10, width: 720, height: 1280, updated_at: issuedAt,
    status: 'ready_for_review', approved_at: null, publishing_at: null, published_at: null,
    published_channels: [], buffer_post_ids: {}, public_urls: {},
  };
  const caption = buildReviewCaption(row, 'youtube');
  const youtube = { title: caption.title, categoryId: '27', madeForKids: false, isAiGenerated: true };
  const input = {
    channelId: destination, text: caption.caption, saveToDraft: true, needsApproval: true,
    mode: 'addToQueue', schedulingType: 'notification', assets: [{ video: { url: videoUrl } }],
    metadata: { youtube },
  };
  const decision = {
    version: 1, decision: 'approved', reviewerId, run, destination, service: 'youtube', organizationId,
    mediaSha: digest(media), candidate, reviewedInput: input, reviewedAt: issuedAt, expiresAt,
    rightsRef: 'rights/fixture', disclosureRef: 'disclosure/fixture', attributionRef: 'attribution/fixture',
    labelRef: 'labels/fixture', rightsCleared: true, inVideoDisclosure: true, attributionVerified: true,
    commercialDisclosureVerified: true, platformLabelsVerified: true, aiGenerated: true,
  };
  const fixtureEnv = {
    OWNER_CONTROL_CODE: 'disposable-owner', EVIDENCE_UPLOAD_CODE: 'disposable-upload',
    BLINDBOX_NATIVE_DRAFTS_ENABLED: 'true',
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_COMMIT_SHA: revision,
    BLINDBOX_NATIVE_RETIREMENT_PROOF: envelope({ issuedAt, expiresAt,
      producerSha256: digest(JSON.stringify([organizationId, destination, tiktokId, serviceId, 'https://www.tiktok.com/@fixture', 'fixture-buffer'])) }),
    BLINDBOX_NATIVE_RETIREMENT_PUBLIC_KEY: pem(publicKey), BLINDBOX_NATIVE_ACTIONS_READ_TOKEN: 'fixture-read',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fixture', BLINDBOX_NATIVE_CLAIM_API_KEY: 'sb_publishable_fixture',
    BLINDBOX_NATIVE_CLAIM_WRITER_TOKEN: 'e30.' + Buffer.from(JSON.stringify({ role: 'blindboxai_native_claim_writer' })).toString('base64url') + '.eA',
    BLINDBOX_NATIVE_BUFFER_TOKEN: 'fixture-buffer', BLINDBOX_NATIVE_BUFFER_ORGANIZATION_ID: organizationId,
    BLINDBOX_NATIVE_YOUTUBE_ID: destination, BLINDBOX_NATIVE_YOUTUBE_CHANNEL: serviceId,
    BLINDBOX_NATIVE_TIKTOK_ID: tiktokId, BLINDBOX_NATIVE_TIKTOK_PROFILE: 'https://www.tiktok.com/@fixture',
    BLINDBOX_NATIVE_CLEARANCE_PUBLIC_KEY: pem(clearance.publicKey),
    BLINDBOX_NATIVE_REVIEWER_KEYS: JSON.stringify({ [reviewerId]: pem(reviewer.publicKey) }),
  };
  const saved = new Map(Object.keys(fixtureEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixtureEnv);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const workflows = {
    357788361: 'publish-approved-reviews.yml', 350417525: 'manual-reviewed-video.yml',
    374487688: 'hair-salon-owner-approval.yml', 330594288: 'autonomous-video.yml',
    369965348: 'owner-blue-live-verify-once.yml', 341546643: 'autonomous-affiliate-loop.yml',
  };
  let ledger, creates = 0, activeWorkflow = false, activeEdge = false, wrongRevision = false, requests = 0;
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    requests++;
    const url = new URL(target);
    if (url.hostname === 'api.github.com') {
      const [, id, runs] = /workflows\/(\d+)(\/runs)?$/.exec(url.pathname);
      if (runs) return Response.json({ total_count: 0, workflow_runs: [] });
      return Response.json({ id: Number(id), path: '.github/workflows/' + workflows[id], state: activeWorkflow ? 'active' : 'disabled_manually' });
    }
    if (url.href === 'https://blindboxai.com/api/health') {
      assert.equal(options.method, 'GET');
      return Response.json({ status: 'ok', app: 'blindboxai', revision: wrongRevision ? 'b'.repeat(40) : revision },
        { headers: { 'Cache-Control': 'no-store' } });
    }
    if (['/functions/v1/review-video-queue', '/functions/v1/published-video-feed'].includes(url.pathname)) {
      assert.equal(options.method, 'HEAD');
      return new Response(null, { status: activeEdge ? 405 : 204,
        headers: { 'Cache-Control': 'no-store', 'X-BlindBox-Legacy-Publishing': 'retired-v1' } });
    }
    if (url.href === videoUrl) return new Response(media, { headers: { 'Content-Type': 'video/mp4' } });
    if (url.pathname === '/rest/v1/review_video_queue') return Response.json([row]);
    if (url.pathname === '/rest/v1/buffer_native_review_decisions') {
      return Response.json([{ ...proofRow, reviewer_id: reviewerId, revoked_at: null, ...signed(decision, reviewer.privateKey) }]);
    }
    if (url.pathname === '/rest/v1/buffer_native_clearances') {
      return Response.json([{ ...proofRow, ...signed({ ...decision, issuedAt }, clearance.privateKey) }]);
    }
    if (url.pathname === '/rest/v1/buffer_native_draft_claims') {
      const claimKey = digest(JSON.stringify([digest(media), destination]));
      const query = url.searchParams;
      assert.equal(options.cache, 'no-store');
      if (options.method === 'GET') {
        assert.equal(options.headers.apikey, fixtureEnv.SUPABASE_SERVICE_ROLE_KEY);
        assert.equal(options.headers.Authorization, 'Bearer ' + fixtureEnv.SUPABASE_SERVICE_ROLE_KEY);
        assert.equal(options.headers['x-blindbox-claim-capability'], undefined);
        assert.equal(query.get('claim_key'), 'eq.' + claimKey);
        assert.equal(query.get('select'), 'claim_key,identity,observed_post_id');
        return Response.json(ledger ? [ledger] : []);
      }
      const body = JSON.parse(options.body);
      const capability = options.headers['x-blindbox-claim-capability'];
      assert.equal(options.headers.apikey, fixtureEnv.BLINDBOX_NATIVE_CLAIM_API_KEY);
      assert.equal(options.headers.Authorization, 'Bearer ' + fixtureEnv.BLINDBOX_NATIVE_CLAIM_WRITER_TOKEN);
      if (options.method === 'POST') {
        assert.equal(query.get('on_conflict'), 'claim_key');
        assert.equal(body.claim_key, claimKey);
        assert.match(body.identity, /^[a-f0-9]{64}$/);
        assert.equal(body.capability_hash, digest(capability));
        ledger = { ...body, observed_post_id: null, confirmed: false };
      } else {
        assert.equal(options.method, 'PATCH');
        assert.equal(query.get('claim_key'), 'eq.' + claimKey);
        assert.equal(query.get('identity'), 'eq.' + ledger.identity);
        assert.equal(query.get('confirmed'), 'eq.false');
        assert.equal(ledger.capability_hash, digest(capability));
        if (body.confirmed === true) {
          assert.equal(query.get('observed_post_id'), 'eq.fixture-draft');
          assert.equal(ledger.observed_post_id, 'fixture-draft');
        } else {
          assert.deepEqual(body, { observed_post_id: 'fixture-draft' });
          assert.equal(query.get('or'), '(observed_post_id.is.null,observed_post_id.eq.fixture-draft)');
        }
        Object.assign(ledger, body);
      }
      return Response.json([ledger]);
    }
    assert.equal(url.hostname, 'api.buffer.com');
    const { query, variables } = JSON.parse(options.body);
    if (query.startsWith('query Organizations')) return Response.json({ data: { account: { organizations: [{ id: organizationId }] } } });
    if (query.startsWith('query Channels')) return Response.json({ data: { channels: [{
      id: tiktokId, service: 'tiktok', externalLink: 'https://www.tiktok.com/@fixture',
      isLocked: false, isDisconnected: false, allowedActions: ['readUpdates','viewChannel'],
    }, {
      id: destination, service: 'youtube', serviceId, allowedActions: ['readUpdates','viewChannel'], isLocked: false, isDisconnected: false,
    }] } });
    const post = { id: 'fixture-draft', channelId: destination, status: 'needs_approval', text: caption.caption };
    if (query.startsWith('mutation CreateNativeDraft')) {
      assert.deepEqual(variables.input, input);
      assert.equal(ledger.confirmed, false);
      assert.match(variables.input.text, new RegExp('campaign=bb-' + run + '&source=youtube'));
      assert.equal(variables.input.needsApproval, true);
      assert.equal(variables.input.saveToDraft, true);
      creates++;
      return Response.json({ data: { createPost: { post } } });
    }
    assert.match(query, /^query ReadNativeDraft/);
    assert.equal(ledger.observed_post_id, post.id);
    return Response.json({ data: { post: {
      ...post, allowedActions: ['viewPost'], channelService: 'youtube', dueAt: null, sentAt: null, externalLink: null,
      sharedNow: false, shareMode: 'addToQueue', schedulingType: 'notification',
      assets: [{ type: 'video', status: 'ready', mimeType: 'video/mp4', source: videoUrl }],
      metadata: { ...youtube, __typename: 'YoutubePostMetadata', category: { categoryId: '27' }, privacy: 'public', type: 'short' },
    } } });
  });
  const request = (code, body = { run, service: 'youtube' }) => new Request('https://example.test/api/owner/native-buffer-draft', {
    method: 'POST', headers: { Authorization: 'Bearer ' + code }, body: JSON.stringify(body),
  });
  assert.equal((await nativeDraft(request(fixtureEnv.EVIDENCE_UPLOAD_CODE))).status, 401);
  assert.equal((await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE, { run, service: 'youtube', approved: true }))).status, 400);
  assert.equal(requests, 0);
  decision.decision = 'denied';
  assert.equal((await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE))).status, 503);
  assert.equal(creates, 0);
  assert.equal(ledger, undefined);
  decision.decision = 'approved';
  const response = await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE));
  assert.equal(response.status, 201, await response.clone().text());
  assert.deepEqual(await response.json(), { state: 'AWAITING_OWNER', id: 'fixture-draft', published: false });
  assert.equal(ledger.confirmed, true);
  const reconciliation = await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE));
  assert.equal(reconciliation.status, 409);
  assert.equal((await reconciliation.json()).id, 'fixture-draft');
  wrongRevision = true;
  assert.equal((await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE))).status, 503);
  wrongRevision = false;
  activeEdge = true;
  assert.equal((await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE))).status, 503);
  activeEdge = false;
  activeWorkflow = true;
  assert.equal((await nativeDraft(request(fixtureEnv.OWNER_CONTROL_CODE))).status, 503);
  assert.equal(creates, 1);
});

test('Edge production routers expose read-only retirement proof and reject legacy writes', async () => {
  const queueRow = { research_run_id: 'rv-0123456789abcdef', status: 'approved', video_url: 'https://fixture.test/review.mp4' };
  const receipt = { ...queueRow, status: 'published', channels: ['youtube'], campaign_id: 'bb-' + queueRow.research_run_id };
  const readQueries = [];
  const db = {
    from(table) {
      const query = { table };
      readQueries.push(query);
      return {
        select(fields) {
          query.fields = fields;
          return this;
        },
        in(column, values) {
          query.filter = { column, values };
          return this;
        },
        order(column, direction) {
          query.order = { column, direction };
          return this;
        },
        range(from, to) {
          assert.equal(table, 'review_video_queue');
          assert.deepEqual([from, to], [0, 9]);
          return { data: [queueRow], error: null };
        },
        limit(count) {
          assert.equal(table, 'published_collectible_videos');
          assert.equal(count, 12);
          return { data: [receipt], error: null };
        },
      };
    },
  };
  function loadRouter(name, functions) {
    const source = readFileSync(new URL('../supabase/functions/' + name + '/index.ts', import.meta.url), 'utf8');
    const extract = ([start, end]) =>
      source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start) + start.length));
    const code = functions.map(extract).join('\n') + source.slice(source.indexOf('Deno.serve('));
    let handler;
    const Deno = { serve: callback => { handler = callback; } };
    const fetch = async (url, options) => {
      assert.equal(url, 'https://www.blindboxai.com/api/owner/control-auth');
      assert.equal(options.method, 'POST');
      return new Response(null, { status: options.headers.Authorization === 'Bearer fixture-owner' ? 204 : 401 });
    };
    const dependencies = {
      Deno, db, fetch, collectPaginatedRows, REVIEW_QUEUE_OVERFLOW_ERROR,
      OWNER_REVIEW_PAGE_SIZE: 10, OWNER_REVIEW_MAX_PAGES: 2,
      clean: value => String(value ?? '').trim(),
      json: (body, status) => Response.json(body, { status }),
    };
    new Function(...Object.keys(dependencies),
      code.replaceAll('req: Request', 'req').replaceAll('body: any', 'body'))(...Object.values(dependencies));
    return handler;
  }
  const queue = loadRouter('review-video-queue', [
    ['async function ownerControlAuthorized', 'function hasOwnerGate'],
    ['async function listReady', 'async function approve'],
  ]);
  const feed = loadRouter('published-video-feed', [['async function handleFeed', 'Deno.serve(']]);
  const target = 'https://fixture.test';
  for (const handle of [queue, feed]) {
    const result = await handle(new Request(target, { method: 'HEAD' }));
    assert.equal(result.status, 204);
    assert.equal(result.headers.get('X-BlindBox-Legacy-Publishing'), 'retired-v1');
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
  }
  const queueAction = (action, authorization) => queue(new Request(target, {
    method: 'POST', headers: { Authorization: authorization ?? 'Bearer invalid' },
    body: JSON.stringify({ action, includeApproved: true }),
  }));
  for (const action of ['approve', 'claim', 'repair_title', 'record_submission', 'record_channel', 'release', 'complete']) {
    assert.equal((await queueAction(action)).status, 410);
  }
  assert.equal((await queueAction('list')).status, 401);
  assert.equal(readQueries.length, 0);
  assert.deepEqual(await (await queueAction('list', 'Bearer fixture-owner')).json(), { ok: true, items: [queueRow] });
  assert.equal((await feed(new Request(target, { method: 'POST' }))).status, 410);
  assert.deepEqual(await (await feed(new Request(target))).json(), { ok: true, items: [receipt] });
  assert.deepEqual(readQueries.map(query => query.filter.values), [['ready_for_review', 'approved'], ['published', 'partial']]);
  assert.match(readQueries[1].fields, /research_run_id.*channels,campaign_id/);
});
