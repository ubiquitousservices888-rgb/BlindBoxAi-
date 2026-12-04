import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  buildApprovalSnapshot,
  verifyApprovalSnapshot,
  approvalIdentityDigest,
} from "../lib/review-approval-identity.mjs";
import {
  ownProductPolicy,
  bindOwnProductPolicy,
  publicOwnProductDisplayTitle,
} from "../lib/review-own-product.mjs";
import { buildReviewCaption } from "../lib/review-caption.mjs";
import { createReviewBufferPublisher } from "../lib/buffer-review-publisher.mjs";
import { verifyReviewUpload } from "../lib/review-upload-verification.mjs";

const MEDIA_BYTES = new TextEncoder().encode("disposable-mp4-bytes-for-pr338");
const MEDIA_SHA256 = createHash("sha256").update(MEDIA_BYTES).digest("hex");
const FINGERPRINTED_URL = `https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/sha256-${MEDIA_SHA256}.mp4`;
const RUN_ID = `rv-${createHash("sha256").update(FINGERPRINTED_URL).digest("hex").slice(0, 16)}`;

const BASE_ROW = {
  research_run_id: RUN_ID,
  video_url: FINGERPRINTED_URL,
  title: "The Fake-Check Field Guide",
  vertical: "sports_cards",
  status: "ready_for_review",
  media_sha256: MEDIA_SHA256,
};

test("P1: buildApprovalSnapshot and verifyApprovalSnapshot bind full immutable identity", () => {
  const { snapshot, digest } = buildApprovalSnapshot({
    row: BASE_ROW,
    youtubeAudience: "not_made_for_kids",
  });
  assert.equal(snapshot.schema_version, 1);
  assert.equal(snapshot.research_run_id, RUN_ID);
  assert.equal(snapshot.media_sha256, MEDIA_SHA256);
  assert.equal(snapshot.reviewed_title, "The Fake-Check Field Guide");
  assert.equal(snapshot.canonical_public_title, "The Fake-Check Field Guide");
  assert.equal(snapshot.own_product_id, "fake_check");
  assert.equal(snapshot.youtube_audience, "not_made_for_kids");
  assert.equal(snapshot.channels.youtube.promotion_mode, "own_product");
  assert.equal(snapshot.channels.tiktok.promotion_mode, "own_product");
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(approvalIdentityDigest(snapshot), digest);

  assert.equal(
    verifyApprovalSnapshot({
      snapshot,
      expectedDigest: digest,
      row: BASE_ROW,
      youtubeAudience: "not_made_for_kids",
    }).valid,
    true,
  );

  // Any mutation between preview and approval must fail closed.
  assert.throws(() => verifyApprovalSnapshot({
    snapshot: { ...snapshot, youtube_audience: "made_for_kids" },
    expectedDigest: digest,
    row: BASE_ROW,
  }), /digest mismatch/);
  assert.throws(() => verifyApprovalSnapshot({
    snapshot,
    expectedDigest: digest,
    row: { ...BASE_ROW, title: "Tampered Title" },
  }), /reviewed_title mismatch/);
  assert.throws(() => verifyApprovalSnapshot({
    snapshot,
    expectedDigest: digest,
    row: { ...BASE_ROW, media_sha256: "b".repeat(64) },
  }), /media_sha256 mismatch/);
});

test("P1: approve-review route sends complete immutable approval identity and rejects drift or suspected re-encodes", async () => {
  const routeSource = readFileSync(new URL("../app/api/owner/approve-review/route.js", import.meta.url), "utf8")
    .replace(/^import .*;\s*$/gm, "")
    .replace(/^export const .*;\s*$/gm, "")
    .replace(/^export /gm, "");

  let capturedApprovePayload = null;
  let currentRow = { ...BASE_ROW };
  let dispatchCount = 0;

  const deps = {
    NextResponse: { json: (body, opts = {}) => ({ body, status: opts.status ?? 200 }) },
    assertOwnerCode: () => {},
    reviewCaptionPreview: (row) => {
      const yt = buildReviewCaption(row, "youtube");
      const tt = buildReviewCaption(row, "tiktok");
      return [
        { channel: "youtube", ok: true, title: yt.title, link: yt.trackedCta, caption: yt.caption, landing: yt.landing.label },
        { channel: "tiktok", ok: true, title: tt.title, link: tt.trackedCta, caption: tt.caption, landing: tt.landing.label },
      ];
    },
    buildApprovalSnapshot,
    dispatchApprovedReviewPublication: async () => {
      dispatchCount += 1;
      return { status: "dispatched", runId: 999 };
    },
    fetch: async (_url, init) => {
      const payload = JSON.parse(init.body);
      if (payload.action === "list") {
        return { ok: true, status: 200, json: async () => ({ items: [currentRow] }) };
      }
      if (payload.action === "approve") {
        capturedApprovePayload = payload;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            state: "APPROVED",
            research_run_id: payload.researchRunId,
            approval_digest: payload.approvalDigest,
          }),
        };
      }
      throw new Error(`Unexpected action: ${payload.action}`);
    },
  };

  const POST = new Function(...Object.keys(deps), `${routeSource}\nreturn POST;`)(...Object.values(deps));
  process.env.GITHUB_OWNER_APPROVAL_TOKEN = "fixture-token";

  const preview = deps.reviewCaptionPreview(BASE_ROW);
  const okRes = await POST({
    headers: { get: () => "Bearer fixture-owner" },
    json: async () => ({
      videoUrl: FINGERPRINTED_URL,
      researchRunId: RUN_ID,
      reviewedTitle: BASE_ROW.title,
      youtubeAudience: "not_made_for_kids",
      mediaSha256: MEDIA_SHA256,
      expectedChannels: preview,
    }),
  });
  assert.equal(okRes.status, 200);
  assert.equal(dispatchCount, 1);
  assert.equal(capturedApprovePayload.action, "approve");
  assert.equal(capturedApprovePayload.researchRunId, RUN_ID);
  assert.equal(capturedApprovePayload.mediaSha256, MEDIA_SHA256);
  assert.equal(capturedApprovePayload.youtubeAudience, "not_made_for_kids");
  assert.equal(capturedApprovePayload.ownProductId, "fake_check");
  assert.match(capturedApprovePayload.approvalDigest, /^[a-f0-9]{64}$/);
  assert.equal(capturedApprovePayload.approvalSnapshot.channels.youtube.caption, preview[0].caption);
  assert.equal(capturedApprovePayload.approvalSnapshot.channels.tiktok.caption, preview[1].caption);

  // Reject preview drift
  const driftedPreview = [{ ...preview[0], link: "https://ubiquity6.gumroad.com/l/fxloos" }, preview[1]];
  const driftRes = await POST({
    headers: { get: () => "Bearer fixture-owner" },
    json: async () => ({
      videoUrl: FINGERPRINTED_URL,
      researchRunId: RUN_ID,
      reviewedTitle: BASE_ROW.title,
      youtubeAudience: "not_made_for_kids",
      expectedChannels: driftedPreview,
    }),
  });
  assert.equal(driftRes.status, 409);

  // Reject suspected re-encode hold
  currentRow = { ...BASE_ROW, duplicate_review_status: "suspected_reencode" };
  const holdRes = await POST({
    headers: { get: () => "Bearer fixture-owner" },
    json: async () => ({
      videoUrl: FINGERPRINTED_URL,
      researchRunId: RUN_ID,
      reviewedTitle: BASE_ROW.title,
      youtubeAudience: "not_made_for_kids",
    }),
  });
  assert.equal(holdRes.status, 409);
  assert.match(holdRes.body.error, /suspected re-encode/);
});

test("P1: Buffer publisher enforces immutable approval snapshot before any provider call and records accepted ID before public verification", async () => {
  const { snapshot, digest } = buildApprovalSnapshot({
    row: BASE_ROW,
    youtubeAudience: "not_made_for_kids",
  });
  let createCalls = 0;
  const events = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url) === FINGERPRINTED_URL) {
      return { status: 206, redirected: false, url: FINGERPRINTED_URL, headers: { get: () => "video/mp4" }, body: { cancel: async () => {} } };
    }
    const body = JSON.parse(init.body);
    const json = (data) => new Response(JSON.stringify({ data }), { headers: { "content-type": "application/json" } });
    if (body.query.includes("query Organizations")) return json({ account: { organizations: [{ id: "org-1", name: "Fixture" }] } });
    if (body.query.includes("query Channels")) {
      return json({
        channels: [
          { id: "ch-yt", service: "youtube", serviceId: "UCwaUc4e4iv2Q4P1nxlVrTvw", isQueuePaused: false, isDisconnected: false, isLocked: false },
          { id: "ch-tt", service: "tiktok", serviceId: "tt-1", isQueuePaused: false, isDisconnected: false, isLocked: false },
        ],
      });
    }
    if (body.query.includes("query Existing")) return json({ posts: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } });
    if (body.query.includes("mutation CreateReviewVideo")) {
      createCalls += 1;
      events.push(`create:${body.variables.input.channelId}`);
      return json({
        createPost: {
          post: {
            id: `post-${createCalls}`,
            text: body.variables.input.text,
            status: "sending",
            channelId: body.variables.input.channelId,
            assets: [{ source: FINGERPRINTED_URL }],
          },
        },
      });
    }
    if (body.query.includes("query VerifySentPost")) {
      const ch = body.variables.postId === "post-1" ? "youtube" : "tiktok";
      const link = ch === "youtube" ? "https://www.youtube.com/watch?v=AbCdEf12345" : "https://www.tiktok.com/@fixture/video/1234567890";
      return json({
        post: {
          id: body.variables.postId,
          channelId: ch === "youtube" ? "ch-yt" : "ch-tt",
          status: "sent",
          externalLink: link,
          text: snapshot.channels[ch].caption,
          assets: [{ source: FINGERPRINTED_URL }],
        },
      });
    }
    throw new Error("Unexpected query");
  };

  const policy = bindOwnProductPolicy(BASE_ROW);
  const publisher = createReviewBufferPublisher({
    token: "fixture",
    organizationId: "org-1",
    fetchImpl,
    promotionPolicy: policy,
    mediaProbe: async () => ({ width: 720, height: 1280, durationSeconds: 20 }),
    publicHttpProbe: async ({ channel }) => {
      events.push(`probe:${channel}`);
      return { status: 200, mediaId: channel === "youtube" ? "AbCdEf12345" : "1234567890", publicMediaAvailable: true, checkedAt: "2026-11-30T00:00:00.000Z" };
    },
  });

  // Snapshot mismatch must fail closed BEFORE any Buffer call
  await assert.rejects(() => publisher({
    channel: "youtube",
    videoUrl: FINGERPRINTED_URL,
    caption: snapshot.channels.youtube.caption,
    title: snapshot.channels.youtube.title,
    reviewRunId: RUN_ID,
    youtubeMadeForKids: true, // contradicts snapshot not_made_for_kids
    expectedApprovalSnapshot: snapshot,
    expectedApprovalDigest: digest,
  }), /does not match immutable approval snapshot/);
  assert.equal(createCalls, 0);

  // Separate verified YouTube and TikTok publication
  for (const channel of ["youtube", "tiktok"]) {
    const res = await publisher({
      channel,
      videoUrl: FINGERPRINTED_URL,
      caption: snapshot.channels[channel].caption,
      title: snapshot.channels[channel].title,
      reviewRunId: RUN_ID,
      youtubeMadeForKids: channel === "youtube" ? false : undefined,
      expectedApprovalSnapshot: snapshot,
      expectedApprovalDigest: digest,
      onAccepted: async ({ postId }) => events.push(`accepted:${channel}:${postId}`),
    });
    assert.equal(res.proofKind, "public_player");
    assert.equal(res.publicHttpStatus, 200);
  }
  assert.deepEqual(events, [
    "create:ch-yt", "accepted:youtube:post-1", "probe:youtube",
    "create:ch-tt", "accepted:tiktok:post-2", "probe:tiktok",
  ]);
  assert.equal(createCalls, 2);

  // Retry with acceptedPostId must not call createPost again
  const retry = await publisher({
    channel: "youtube",
    videoUrl: FINGERPRINTED_URL,
    caption: snapshot.channels.youtube.caption,
    title: snapshot.channels.youtube.title,
    reviewRunId: RUN_ID,
    youtubeMadeForKids: false,
    expectedApprovalSnapshot: snapshot,
    expectedApprovalDigest: digest,
    acceptedPostId: "post-1",
  });
  assert.equal(retry.duplicate, true);
  assert.equal(createCalls, 2);
});

test("P2: explicit product selection is deterministic, preserves existing owner runs, and persists canonical title", () => {
  // Existing explicit owner run preserved
  const existingRun = {
    research_run_id: "rv-f98394fe47851ae2",
    title: "Fake chick Field guide for gum road",
    status: "published",
    video_url: "https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/1795818317360-4643.mp4",
    canonical_public_title: "The Fake-Check Field Guide",
  };
  assert.equal(publicOwnProductDisplayTitle(existingRun), "The Fake-Check Field Guide");
  assert.equal(new URL(ownProductPolicy.forItem({ ...existingRun, status: "ready_for_review" }, "youtube").url).pathname, "/l/fxloos");

  // New upload with explicit selected_product deterministically selects bundle
  const newExplicit = { ...BASE_ROW, selected_product: "sports_card_bundle" };
  const built = ownProductPolicy.forItem(newExplicit, "youtube");
  assert.equal(new URL(built.url).pathname, "/l/fxloos");
  assert.equal(built.product, "sports_card_bundle");

  // Ambiguous or unknown selected_product throws rather than guessing
  assert.throws(() => ownProductPolicy.forItem({ ...BASE_ROW, selected_product: "ambiguous_bundle" }, "youtube"), /Ambiguous or unknown/);

  // Published feed edge function uses canonical_public_title
  const feedEdge = readFileSync(new URL("../supabase/functions/published-video-feed/index.ts", import.meta.url), "utf8");
  assert.match(feedEdge, /queueRow\.canonical_public_title/);
});

test("P2: verifyReviewUpload returns trusted mediaSha256 and review-video-queue enforces SHA-256 uniqueness and re-encode hold", async () => {
  const path = `media/review/sha256-${MEDIA_SHA256}.mp4`;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(MEDIA_BYTES);
      controller.close();
    },
  });
  const proof = await verifyReviewUpload({
    path,
    sizeBytes: MEDIA_BYTES.byteLength,
    fetchImpl: async () => ({
      status: 200,
      redirected: false,
      url: FINGERPRINTED_URL,
      headers: { get: (k) => (k.toLowerCase() === "content-type" ? "video/mp4" : null) },
      body: stream,
    }),
  });
  assert.equal(proof.verified, true);
  assert.equal(proof.mediaSha256, MEDIA_SHA256);

  const queueEdge = readFileSync(new URL("../supabase/functions/review-video-queue/index.ts", import.meta.url), "utf8");
  assert.match(queueEdge, /eq\("media_sha256", mediaSha256\)/);
  assert.match(queueEdge, /suspected_reencode/);
  assert.match(queueEdge, /23505/);
});
