import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DISCLOSURE } from "../lib/daily-product-pipeline.mjs";
import { REVIEW_YOUTUBE_CHANNEL_ID } from "../lib/buffer-review-publisher.mjs";
import { reconcilePublicVideoUrls, receiptDiagnosticRows } from "./reconcile-public-video-urls.mjs";

const row = { research_run_id: "rv-0123456789abcdef", video_url: "https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/disposable.mp4", buffer_post_ids: { youtube: "known-post" } };
const post = { id: "known-post", channelId: "yt-channel", status: "sent", externalLink: "https://youtu.be/AbCdEf12345", assets: [{ source: row.video_url }],
  text: `https://blindboxai.com/?campaign=bb-${row.research_run_id}&source=youtube\n${DISCLOSURE}` };

function options(overrides = {}) {
  const operations = [];
  return { operations, input: { inventory: [row], token: "disposable-token", organizationId: "disposable-org",
    fetchImpl: async (url, init) => {
      if (url === row.video_url) {
        assert.equal(init.credentials, "omit");
        assert.equal(init.headers.Authorization, undefined);
        return new Response("fixture media", { headers: { "content-type": "video/mp4" } });
      }
      assert.equal(url, "https://api.buffer.com");
      assert.equal(init.redirect, "error");
      const body = JSON.parse(init.body);
      assert.doesNotMatch(body.query, /mutation/);
      operations.push(body);
      const data = body.query.includes("query Organizations") ? { account: { organizations: [{ id: "disposable-org" }] } }
        : body.query.includes("query Channels") ? { channels: [{ id: "yt-channel", service: "youtube", serviceId: REVIEW_YOUTUBE_CHANNEL_ID }] }
        : body.query.includes("query VerifySentPost") ? { post: { ...post, ...overrides } }
        : (() => { throw new Error("Unexpected GraphQL operation"); })();
      return new Response(JSON.stringify({ data }));
    },
    probeImpl: async () => ({ status: 200, publicMediaAvailable: true, mediaId: "AbCdEf12345", checkedAt: "2026-10-25T20:00:00Z" }),
  } };
}

test("historical receipt reconciliation reads only exact IDs and returns separate missing-ID evidence", async () => {
  const s = options();
  const results = await reconcilePublicVideoUrls(s.input);
  assert.equal(results[0].status, "HISTORICAL_OBSERVATION");
  assert.equal(results[0].evidenceScope, "HISTORICAL_OBSERVATION");
  assert.equal(results[0].sourceProof.approvalBound, false);
  assert.equal(results[0].candidatePublicUrl, "https://www.youtube.com/watch?v=AbCdEf12345");
  assert.equal(results[0].publicUrl, undefined);
  assert.equal(results[1].reason, "MISSING_PROVIDER_POST_ID");
  const reads = s.operations.filter(op => !/query (?:Organizations|Channels)\b/.test(op.query));
  assert.equal(reads.length, 1);
  for (const operation of reads) {
    assert.match(operation.query, /query VerifySentPost\(\$postId: PostId!\)/);
    assert.match(operation.query, /post\(input: \{ id: \$postId \}\)/);
    assert.deepEqual(operation.variables, { postId: "known-post" });
  }
});

test("receipt, source-media, campaign and private-page failures never produce a verified URL", async () => {
  for (const [overrides, reason] of [
    [{ channelId: "wrong-channel" }, "PROVIDER_IDENTITY_MISMATCH"],
    [{ assets: [{ source: "https://unapproved.example/video.mp4" }] }, "APPROVED_MEDIA_IDENTITY_UNVERIFIED"],
    [{ text: `https://blindboxai.com/\n${DISCLOSURE}` }, "APPROVED_ATTRIBUTION_UNVERIFIED"],
    [{ externalLink: "https://youtube.com.attacker.example/watch?v=AbCdEf12345" }, "PUBLIC_MEDIA_UNVERIFIED"],
    [{ status: "error" }, "PROVIDER_NOT_SENT"],
  ]) {
    const s = options(overrides);
    assert.equal((await reconcilePublicVideoUrls(s.input))[0].reason, reason);
  }
  const s = options();
  s.input.probeImpl = async () => { throw new Error("private page containing untrusted details"); };
  const receipts = await reconcilePublicVideoUrls(s.input);
  assert.equal(receipts[0].reason, "PUBLIC_MEDIA_UNVERIFIED");
  assert.doesNotMatch(JSON.stringify(receipts), /untrusted details|disposable-token/);
});

test("duplicate provider IDs are rejected before any network request", async () => {
  const s = options();
  s.input.inventory = [row, { ...row, research_run_id: "rv-1111111111111111" }];
  await assert.rejects(() => reconcilePublicVideoUrls(s.input), /duplicate inventory/);
  assert.equal(s.operations.length, 0);
});

test("multiple missing provider IDs remain separate unverified rows", async () => {
  const s = options();
  s.input.inventory = [row, { ...row, research_run_id: "rv-1111111111111111", buffer_post_ids: { youtube: null, tiktok: null } },
    { ...row, research_run_id: "rv-2222222222222222", buffer_post_ids: { youtube: null, tiktok: null } }];
  const receipts = await reconcilePublicVideoUrls(s.input);
  assert.deepEqual(receipts.filter(r => r.reason === "MISSING_PROVIDER_POST_ID").map(({ researchRunId, channel }) => [researchRunId, channel]), [
    ["rv-0123456789abcdef", "tiktok"],
    ["rv-1111111111111111", "youtube"],
    ["rv-1111111111111111", "tiktok"],
    ["rv-2222222222222222", "youtube"],
    ["rv-2222222222222222", "tiktok"],
  ]);
});

test("missing Buffer configuration fails before account reads", async () => {
  for (const change of [{ token: "" }, { organizationId: "" }]) {
    const s = options();
    await assert.rejects(() => reconcilePublicVideoUrls({ ...s.input, ...change }), /configuration unavailable/);
    assert.equal(s.operations.length, 0);
  }
});

test("failed checks retain a labelled permalink candidate and fixed non-secret diagnostics", async () => {
  const s = options();
  s.input.probeImpl = async () => { throw Object.assign(new Error("untrusted raw response"), { reason: "PUBLIC_HTTP_STATUS", httpStatus: 403 }); };
  const [receipt] = await reconcilePublicVideoUrls(s.input);
  assert.equal(receipt.status, "UNVERIFIED");
  assert.equal(receipt.candidatePublicUrl, "https://www.youtube.com/watch?v=AbCdEf12345");
  assert.equal(receipt.publicCheckReason, "PUBLIC_HTTP_STATUS");
  assert.equal(receipt.publicHttpStatus, 403);
  assert.doesNotMatch(JSON.stringify(receipt), /untrusted raw/);
  const media = options({ assets: [{ source: "https://unapproved.example/private-source.mp4?token=never-print" }] });
  const [mismatch] = await reconcilePublicVideoUrls(media.input);
  assert.deepEqual(mismatch.sourceMatchTypes, ["OTHER_HTTPS_SOURCE"]);
  assert.equal(mismatch.sourceAssetCount, 1);
  assert.equal(mismatch.status, "UNVERIFIED");
  assert.equal(mismatch.sourceProof.sourceHost, "unapproved.example");
  assert.doesNotMatch(JSON.stringify(mismatch), /private-source|never-print|token=/);
  const malformed = options({ assets: [null] });
  const [invalidAsset] = await reconcilePublicVideoUrls(malformed.input);
  assert.equal(invalidAsset.status, "UNVERIFIED");
  assert.deepEqual(invalidAsset.sourceMatchTypes, ["SOURCE_NOT_A_URL"]);
});

test("a byte-proven approved-host mirror can reconcile, while a hash mismatch cannot reach public verification", async () => {
  for (const matched of [true, false]) {
    const s = options({ assets: [{ source: "https://disposable.public.blob.vercel-storage.com/media/review/mirror.mp4" }] });
    let probes = 0;
    s.input.sourceProbeImpl = async () => ({ matched: false, observedMatch: matched, approvalBound: false, method: "SHA256", ...(matched ? {} : { reason: "SOURCE_BYTES_DIFFER" }) });
    s.input.probeImpl = async () => { probes++; return { status: 200, publicMediaAvailable: true, mediaId: "AbCdEf12345", checkedAt: "2026-10-26T12:00:00Z" }; };
    const [receipt] = await reconcilePublicVideoUrls(s.input);
    assert.equal(receipt.status, matched ? "HISTORICAL_OBSERVATION" : "UNVERIFIED");
    assert.equal(receipt.providerIdentityVerified, true);
    assert.equal(receipt.attributionVerified, true);
    assert.equal(probes, matched ? 1 : 0);
  }
});

test("historical direct Gumroad receipts require actual approval and exact captions on both channels", async () => {
  const video_url = "https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/1795749758411-4643.mp4";
  const research_run_id = "rv-46e2ab7acda58ff9";
  const reviewed_title = "The fake test field guide";
  const directRow = { research_run_id, video_url, reviewed_title, buffer_post_ids: { youtube: "own-yt", tiktok: "own-tt" } };
  const channels = [
    { id: "own-yt-channel", service: "youtube", serviceId: REVIEW_YOUTUBE_CHANNEL_ID },
    { id: "own-tt-channel", service: "tiktok", serviceId: "fixture-tiktok" },
  ];
  const publicUrls = { youtube: "https://www.youtube.com/watch?v=AbCdEf12345", tiktok: "https://www.tiktok.com/@fixture/video/1234567890" };
  const ids = { youtube: "AbCdEf12345", tiktok: "1234567890" };
  const caption = channel => "The Fake-Check Field Guide\nOur digital collecting resource: Sports Card Collecting Series. Get it on Gumroad:\nhttps://ubiquity6.gumroad.com/l/fxloos?utm_source=" + channel + "&utm_campaign=bb-" + research_run_id;
  for (const [status, mismatch, valid] of [["approved", false, true], ["publishing", false, true], ["published", false, true], ["published", true, false], ["rejected", false, false], ["ready_for_review", false, false], [undefined, false, false]]) {
    let probes = 0;
    const results = await reconcilePublicVideoUrls({
      inventory: [{ ...directRow, status }], token: "disposable-token", organizationId: "disposable-org",
      fetchImpl: async (url, init) => {
        assert.equal(url, "https://api.buffer.com");
        const body = JSON.parse(init.body);
        assert.doesNotMatch(body.query, /mutation/);
        let data;
        if (body.query.includes("query Organizations")) data = { account: { organizations: [{ id: "disposable-org" }] } };
        else if (body.query.includes("query Channels")) data = { channels };
        else if (body.query.includes("query VerifySentPost")) {
          const channel = body.variables.postId === "own-yt" ? "youtube" : "tiktok";
          data = { post: { id: body.variables.postId, channelId: channels.find(c => c.service === channel).id, status: "sent", externalLink: publicUrls[channel], assets: [{ source: video_url }], text: mismatch ? caption(channel).replace("/l/fxloos", "/l/bjfpgf") : caption(channel) } };
        } else throw new Error("Unexpected read-only provider request");
        return new Response(JSON.stringify({ data }));
      },
      sourceProbeImpl: async () => ({ matched: false, observedMatch: true, approvalBound: false, method: "SHA256" }),
      probeImpl: async ({ channel }) => { probes++; return { status: 200, publicMediaAvailable: true, mediaId: ids[channel], checkedAt: "2026-11-26T00:00:00Z" }; },
    });
    assert.equal(results.length, 2);
    for (const receipt of results) {
      assert.equal(receipt.status, valid ? "HISTORICAL_OBSERVATION" : "UNVERIFIED");
      if (valid) {
        assert.equal(receipt.monetizationMode, "own_product");
        assert.equal(receipt.attributionVerified, true);
        assert.equal(receipt.publicTitleVerification, receipt.channel === "youtube" ? "UNVERIFIED" : "NOT_APPLICABLE");
      } else {
        assert.equal(receipt.reason, "APPROVED_ATTRIBUTION_UNVERIFIED");
        assert.equal(receipt.publicTitleVerification, undefined);
      }
    }
    assert.equal(probes, valid ? 2 : 0);
  }
});


test("stored approval observation rejects changed caption and same-URL overwritten bytes before public probe", async () => {
  const media_sha256 = createHash("sha256").update("fixture media").digest("hex");
  const snapshot = { schema_version: 1, research_run_id: row.research_run_id,
    video_url: row.video_url, media_sha256, channels: { youtube: { caption: post.text } } };
  const approved = { ...row, media_sha256, size_bytes: Buffer.byteLength("fixture media"), approval_snapshot: snapshot };
  for (const scenario of ["valid", "caption", "overwrite", "missing-hash", "unbound-probe"]) {
    const s = options(scenario === "caption" ? { text: post.text + "!" } : {});
    s.input.inventory = [scenario === "missing-hash" ? { ...approved, media_sha256: null,
      approval_snapshot: { ...snapshot, media_sha256: null } } : approved];
    const originalFetch = s.input.fetchImpl;
    if (scenario === "overwrite") s.input.fetchImpl = async (url, init) => url === row.video_url
      ? new Response("altered media", { headers: { "content-type": "video/mp4" } }) : originalFetch(url, init);
    if (scenario === "unbound-probe") s.input.sourceProbeImpl = async () => ({ matched: true, method: "SHA256" });
    let probes = 0;
    const probe = s.input.probeImpl;
    s.input.probeImpl = async () => { probes++; return probe(); };
    const [receipt] = await reconcilePublicVideoUrls(s.input);
    assert.equal(receipt.evidenceScope, "STORED_APPROVAL_OBSERVATION");
    assert.equal(receipt.status, scenario === "valid" ? "VERIFIED" : "UNVERIFIED", scenario);
    assert.equal(probes, scenario === "valid" ? 1 : 0, scenario);
    if (scenario === "valid") assert.equal(receipt.sourceProof.approvalBound, true);
    else assert.equal(receipt.reason, scenario === "caption" ? "APPROVED_CAPTION_UNVERIFIED" : "APPROVED_MEDIA_IDENTITY_UNVERIFIED");
  }
});

test("snapshot identity failures are not mislabeled as caption failures", async () => {
  const media_sha256 = createHash("sha256").update("fixture media").digest("hex");
  const snapshot = { schema_version: 1, research_run_id: row.research_run_id,
    video_url: row.video_url, media_sha256, channels: { youtube: { caption: post.text } } };
  for (const change of [{ schema_version: 2 }, { research_run_id: "rv-1111111111111111" },
    { video_url: row.video_url + "?changed=1" }, { media_sha256: "a".repeat(64) }]) {
    const s = options();
    s.input.inventory = [{ ...row, media_sha256, size_bytes: 13, approval_snapshot: { ...snapshot, ...change } }];
    s.input.probeImpl = () => assert.fail("unexpected public probe");
    s.input.sourceProbeImpl = () => assert.fail("unexpected source probe");
    const [receipt] = await reconcilePublicVideoUrls(s.input);
    assert.equal(receipt.status, "UNVERIFIED");
    assert.equal(receipt.reason, "APPROVED_MEDIA_IDENTITY_UNVERIFIED");
  }
});

test("public receipt diagnostics retain row and channel without exposing private identifiers", () => {
  const rows = receiptDiagnosticRows([
    { researchRunId: "private-run", channel: "youtube", postId: "private-post", candidatePublicUrl: "https://fixture.invalid/private", status: "UNVERIFIED", reason: "PUBLIC_MEDIA_UNVERIFIED" },
    { channel: "tiktok", status: "HISTORICAL_OBSERVATION", reason: "HISTORICAL_ONLY_NOT_APPROVAL_PROOF" },
    { channel: "youtube", status: "UNVERIFIED", reason: "raw provider token=private" },
  ]);
  assert.deepEqual(rows[0], { row: 1, channel: "youtube", status: "UNVERIFIED", reason: "PUBLIC_MEDIA_UNVERIFIED" });
  assert.equal(rows[1].row, 1);
  assert.equal(rows[2].row, 2);
  assert.equal(rows[2].reason, undefined);
  assert.doesNotMatch(JSON.stringify(rows), /private|fixture.invalid|token=/);
});
