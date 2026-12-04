import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { createReviewSourceVerifier } from "../lib/review-source-identity.mjs";

const approvedUrl = "https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/approved.mp4";
const sourceUrl = "https://disposable.public.blob.vercel-storage.com/media/review/mirror.mp4?token=never-log";
const backfillUrl = "https://buffer-updates-media-backfill-bucket.s3.amazonaws.com/disposable-copy?signature=never-log";

test("disposable HTTP source mirror requires complete equal bytes and rereads bounded credentialless GETs", async (t) => {
  const bytes = Buffer.from("approved disposable video bytes");
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, undefined);
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": bytes.length });
    res.end(req.url === "/wrong" ? Buffer.alloc(bytes.length) : bytes);
  });
  server.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  let calls = 0;
  const verifier = createReviewSourceVerifier({ fetchImpl: async (url, init) => {
    calls++;
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, undefined);
    return fetch(`http://127.0.0.1:${server.address().port}/${url.includes("wrong.mp4") ? "wrong" : "same"}`, init)
      .then(async r => new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers }));
  } });
  const proof = await verifier({ approvedUrl, sourceUrl, expectedSizeBytes: bytes.length });
  assert.equal(proof.matched, false);
  assert.equal(proof.observedMatch, true);
  assert.equal(proof.method, "SHA256");
  assert.equal(proof.approvedSha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(proof.sourceSha256, proof.approvedSha256);
  await verifier({ approvedUrl, sourceUrl, expectedSizeBytes: bytes.length });
  assert.equal(calls, 4);
  const bufferCopy = await verifier({ approvedUrl, sourceUrl: backfillUrl, expectedSizeBytes: bytes.length });
  assert.equal(bufferCopy.matched, false);
  assert.equal(bufferCopy.observedMatch, true);
  assert.equal(bufferCopy.method, "SHA256");
  assert.equal(bufferCopy.sourceSha256, proof.approvedSha256);
  assert.doesNotMatch(JSON.stringify(bufferCopy), /never-log|signature=/);
  assert.equal((await verifier({ approvedUrl, sourceUrl: sourceUrl.replace("mirror.mp4", "wrong.mp4") })).observationReason, "SOURCE_BYTES_DIFFER");
  assert.equal((await verifier({ approvedUrl, sourceUrl, expectedSizeBytes: 1 })).observationReason, "APPROVED_SOURCE_SIZE_MISMATCH");
  assert.doesNotMatch(JSON.stringify(proof), /never-log|token=/);
});

test("unapproved, credentialed and nonstandard-port sources are rejected before any network call", async () => {
  const verifier = createReviewSourceVerifier({ fetchImpl: async () => { throw new Error("Must not fetch"); } });
  for (const source of ["https://127.0.0.1/mirror.mp4", "https://other.example/mirror.mp4", sourceUrl.replace("https://", "https://secret@"), sourceUrl.replace(".com/", ".com:8443/"),
    backfillUrl.replace(".amazonaws.com/", ".amazonaws.com.attacker.example/"), backfillUrl.replace("buffer-updates-media-backfill-bucket", "other-bucket"), backfillUrl.replace("https://", "http://")]) {
    assert.equal((await verifier({ approvedUrl, sourceUrl: source })).reason, "SOURCE_URL_UNAPPROVED");
  }
  assert.equal((await verifier({ approvedUrl: backfillUrl, sourceUrl: backfillUrl })).reason, "SOURCE_URL_UNAPPROVED");
  for (const source of [
    "https://buffer-updates-media-backfill-bucket.s3.amazonaws.com/",
    backfillUrl.replace("https://", "https://secret@"),
    backfillUrl.replace(".amazonaws.com/", ".amazonaws.com:8443/"),
    backfillUrl + "#fragment",
  ]) {
    assert.equal((await verifier({ approvedUrl, sourceUrl: source })).reason, "SOURCE_URL_UNAPPROVED");
  }
});

test("source size limits, redirects, MIME, raw errors and stalled bodies fail closed", async () => {
  for (const [response, reason] of [
    [new Response("x", { status: 403 }), "SOURCE_HTTP_STATUS"],
    [new Response("x", { headers: { "content-type": "text/html" } }), "SOURCE_CONTENT_TYPE"],
    [new Response("x", { headers: { "content-type": "video/mp4", "content-length": String(101 * 1024 * 1024) } }), "SOURCE_SIZE_LIMIT"],
    [new Response(new Uint8Array(101 * 1024 * 1024), { headers: { "content-type": "video/mp4" } }), "SOURCE_SIZE_LIMIT"],
    [{ status: 200, redirected: true, body: new Response("x").body }, "SOURCE_REDIRECT"],
  ]) {
    const verify = createReviewSourceVerifier({ fetchImpl: async () => response instanceof Response ? response.clone() : { ...response, body: new Response("x").body } });
    const proof = await verify({ approvedUrl, sourceUrl });
    assert.equal(proof.reason, reason);
    assert.equal(proof.sourceHost, "disposable.public.blob.vercel-storage.com");
  }
  const stalled = createReviewSourceVerifier({ timeoutMs: 15, fetchImpl: async () => new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "video/mp4" } }) });
  assert.equal((await stalled({ approvedUrl, sourceUrl })).reason, "SOURCE_TIMEOUT");
  const unsafeError = createReviewSourceVerifier({ fetchImpl: async () => { throw Object.assign(new Error("private token=never-log"), { sourceProofReason: "private token=never-log" }); } });
  assert.doesNotMatch(JSON.stringify(await unsafeError({ approvedUrl, sourceUrl })), /private|never-log|token=/);
});

test("approval-bound same URL must verify stored bytes and refuse overwrites even after a previous pass", async () => {
  const bytes = Buffer.from("approved video bytes");
  const digest = createHash("sha256").update(bytes).digest("hex");
  let current = bytes;
  let calls = 0;
  const verify = createReviewSourceVerifier({ fetchImpl: async () => {
    calls++;
    return new Response(current, { headers: { "content-type": "video/mp4" } });
  } });
  const input = { approvedUrl, sourceUrl: approvedUrl, expectedSizeBytes: bytes.length, expectedMediaSha256: digest, requireApprovalBinding: true };
  const proof = await verify(input);
  assert.equal(proof.matched, true);
  assert.equal(proof.approvalBound, true);
  assert.equal(calls, 1);
  current = Buffer.alloc(bytes.length, 88);
  const changed = await verify(input);
  assert.equal(changed.matched, false);
  assert.equal(changed.reason, "APPROVED_SOURCE_DIGEST_MISMATCH");
  assert.equal(calls, 2);
});

test("approval-bound mirror requires stored digest and size for both locations", async () => {
  const bytes = Buffer.from("approved video bytes");
  const changed = Buffer.alloc(bytes.length, 88);
  const digest = createHash("sha256").update(bytes).digest("hex");
  let approved = bytes, mirror = bytes, calls = 0;
  const verify = createReviewSourceVerifier({ fetchImpl: async (url) => {
    calls++;
    return new Response(url === approvedUrl ? approved : mirror, { headers: { "content-type": "video/mp4" } });
  } });
  const input = { approvedUrl, sourceUrl, expectedSizeBytes: bytes.length, expectedMediaSha256: digest, requireApprovalBinding: true };
  for (const invalid of [{ expectedMediaSha256: null }, { expectedSizeBytes: null }, { expectedSizeBytes: "20" }, { expectedMediaSha256: "wrong" }]) {
    const proof = await verify({ ...input, ...invalid });
    assert.equal(proof.matched, false);
    assert.equal(proof.reason, "APPROVED_MEDIA_IDENTITY_REQUIRED");
  }
  assert.equal(calls, 0);
  assert.equal((await verify(input)).approvalBound, true);
  mirror = Buffer.alloc(bytes.length + 1, 88);
  assert.equal((await verify(input)).reason, "SOURCE_SIZE_MISMATCH");
  mirror = changed;
  assert.equal((await verify(input)).reason, "SOURCE_DIGEST_MISMATCH");
  approved = changed;
  assert.equal((await verify(input)).reason, "APPROVED_SOURCE_DIGEST_MISMATCH");
  approved = mirror = bytes;
  assert.equal((await verify({ ...input, expectedSizeBytes: bytes.length + 1 })).reason, "APPROVED_SOURCE_SIZE_MISMATCH");
});

test("legacy URL equality alone is not byte or approval proof", async () => {
  let calls = 0;
  const verify = createReviewSourceVerifier({ fetchImpl: async () => {
    calls++;
    return new Response("legacy bytes", { headers: { "content-type": "video/mp4" } });
  } });
  const proof = await verify({ approvedUrl, sourceUrl: approvedUrl });
  assert.equal(calls, 1);
  assert.equal(proof.matched, false);
  assert.equal(proof.observedMatch, true);
  assert.equal(proof.approvalBound, false);
  assert.equal(proof.method, "SHA256");
});


test("historical observations reread both sources and cannot certify approved media", async () => {
  const original = Buffer.from("original bytes");
  const changed = Buffer.alloc(original.length, 88);
  let approved = original, mirror = original, calls = 0;
  const verify = createReviewSourceVerifier({ fetchImpl: async url => {
    calls++;
    return new Response(url === approvedUrl ? approved : mirror, { headers: { "content-type": "video/mp4" } });
  } });
  const first = await verify({ approvedUrl, sourceUrl });
  assert.equal(first.matched, false);
  assert.equal(first.observedMatch, true);
  assert.equal(first.approvalBound, false);
  assert.equal(first.reason, "HISTORICAL_ONLY_NOT_APPROVAL_PROOF");
  mirror = changed;
  const second = await verify({ approvedUrl, sourceUrl });
  assert.equal(second.matched, false);
  assert.equal(second.observedMatch, false);
  assert.equal(second.observationReason, "SOURCE_BYTES_DIFFER");
  assert.equal(calls, 4);
  approved = changed;
  assert.equal((await verify({ approvedUrl, sourceUrl })).observedMatch, true);
  assert.equal(calls, 6);
});

test("historical observation must detect changed mirror bytes on a second read", async () => {
  let mirror = "original";
  const verify = createReviewSourceVerifier({ fetchImpl: async url => new Response(url === approvedUrl ? "original" : mirror, { headers: { "content-type": "video/mp4" } }) });
  const first = await verify({ approvedUrl, sourceUrl });
  assert.equal(first.observedMatch ?? first.matched, true);
  mirror = "replaced";
  const second = await verify({ approvedUrl, sourceUrl });
  assert.equal(second.observedMatch ?? second.matched, false);
});

// Stream the actual staging maximum in small reusable chunks; do not allocate a whole video.
test("approval-bound source accepts the staging 100 MiB limit and rejects one byte above", async () => {
  const cap = 100 * 1024 * 1024;
  const chunk = new Uint8Array(256 * 1024).fill(42);
  const hash = createHash("sha256");
  for (let offset = 0; offset < cap; offset += chunk.length) hash.update(chunk);
  const expectedMediaSha256 = hash.digest("hex");
  let reads = 0;
  const verify = createReviewSourceVerifier({ fetchImpl: async () => {
    reads++;
    let left = cap;
    return new Response(new ReadableStream({ pull(controller) {
      if (left === 0) return controller.close();
      controller.enqueue(chunk); left -= chunk.length;
    } }), { headers: { "content-type": "video/mp4", "content-length": String(cap) } });
  } });
  const args = { approvedUrl, sourceUrl: approvedUrl, expectedMediaSha256, expectedSizeBytes: cap, requireApprovalBinding: true };
  assert.equal((await verify(args)).approvalBound, true);
  assert.equal(reads, 1);
  assert.equal((await verify({ ...args, expectedSizeBytes: cap + 1 })).reason, "SOURCE_SIZE_LIMIT");
  assert.equal(reads, 1);
});
