import { createHash } from "node:crypto";
import { assertApprovedReviewVideoUrl } from "./review-publish-safety.mjs";

const MAX_BYTES = 32 * 1024 * 1024;
// Observed on all ten authenticated, exact-ID TikTok receipts in diagnostic
// 40327425667. This only permits reading the copy; complete byte equality is
// still required and it is never accepted as the owner-approved source URL.
const BUFFER_BACKFILL_HOST = "buffer-updates-media-backfill-bucket.s3.amazonaws.com";
const MP4_TYPES = new Set(["video/mp4", "application/mp4", "application/octet-stream"]);
const FAILURE_REASONS = new Set(["SOURCE_TIMEOUT", "SOURCE_HTTP_STATUS", "SOURCE_REDIRECT", "SOURCE_CONTENT_TYPE", "SOURCE_SIZE_LIMIT", "SOURCE_BODY_UNREADABLE", "SOURCE_SIZE_MISMATCH", "SOURCE_REQUEST_FAILED"]);

function approvedSource(value, providerCopy = false) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) throw new Error("SOURCE_URL_UNAPPROVED");
  if (!(providerCopy && url.hostname === BUFFER_BACKFILL_HOST && url.pathname !== "/")) assertApprovedReviewVideoUrl(value);
  return url;
}

export function reviewSourceHost(value) {
  try {
    const url = new URL(value);
    // Hostnames only: never return paths, query strings, credentials or raw errors.
    return /^[a-z0-9.-]{1,253}$/i.test(url.hostname) ? url.hostname : "INVALID_HOST";
  } catch { return "INVALID_HOST"; }
}

async function digestSource(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  let timer, response, reader;
  const fail = (reason) => Object.assign(new Error("Source-byte verification unavailable"), { sourceProofReason: reason });
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(fail("SOURCE_TIMEOUT")); }, timeoutMs); }),
      (async () => {
        response = await fetchImpl(url.href, { method: "GET", redirect: "error", credentials: "omit", cache: "no-store",
          headers: { Accept: "video/mp4, application/mp4, application/octet-stream" }, signal: controller.signal });
        if (response.status !== 200) throw fail("SOURCE_HTTP_STATUS");
        if (response.redirected || (response.url && response.url !== url.href)) throw fail("SOURCE_REDIRECT");
        if (!MP4_TYPES.has(String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase())) throw fail("SOURCE_CONTENT_TYPE");
        const declared = response.headers.get("content-length");
        if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_BYTES)) throw fail("SOURCE_SIZE_LIMIT");
        reader = response.body?.getReader();
        if (!reader) throw fail("SOURCE_BODY_UNREADABLE");
        const hash = createHash("sha256");
        let bytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) throw fail("SOURCE_TIMEOUT");
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_BYTES) throw fail("SOURCE_SIZE_LIMIT");
          hash.update(value);
        }
        if (!bytes || (declared !== null && Number(declared) !== bytes)) throw fail("SOURCE_SIZE_MISMATCH");
        return { sha256: hash.digest("hex"), sizeBytes: bytes };
      })(),
    ]);
  } catch (error) {
    if (FAILURE_REASONS.has(error?.sourceProofReason)) throw error;
    throw fail("SOURCE_REQUEST_FAILED");
  } finally {
    clearTimeout(timer);
    controller.abort();
    try { void (reader ? reader.cancel() : response?.body?.cancel())?.catch(() => {}); } catch {}
  }
}

// Historical comparison is observation only. Approval-bound verification requires
// a trusted, stored digest and size, and never reuses a previous fetch. Neither
// mode proves the public player is serving identical bytes.
export function createReviewSourceVerifier({ fetchImpl = fetch, timeoutMs = 20000, now = () => new Date() } = {}) {
  const cache = new Map();
  const boundedTimeout = Math.max(10, Math.min(30000, Number(timeoutMs) || 20000));
  function digest(url) {
    if (!cache.has(url.href)) cache.set(url.href, digestSource(url, fetchImpl, boundedTimeout));
    return cache.get(url.href);
  }
  return async ({ approvedUrl, sourceUrl, expectedSizeBytes, expectedMediaSha256, requireApprovalBinding = false }) => {
    let approved, source;
    try { approved = approvedSource(approvedUrl); source = approvedSource(sourceUrl, true); }
    catch { return { matched: false, reason: "SOURCE_URL_UNAPPROVED", sourceHost: reviewSourceHost(sourceUrl) }; }
    const strict = requireApprovalBinding || expectedMediaSha256 !== undefined;
    if (strict && (typeof expectedMediaSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedMediaSha256) ||
        !Number.isSafeInteger(expectedSizeBytes) || expectedSizeBytes <= 0 || expectedSizeBytes > MAX_BYTES)) {
      return { matched: false, approvalBound: false, reason: "APPROVED_MEDIA_IDENTITY_REQUIRED" };
    }
    try {
      const read = strict ? url => digestSource(url, fetchImpl, boundedTimeout) : digest;
      const approvedRead = read(approved);
      const [expected, observed] = await Promise.all([approvedRead, approved.href === source.href ? approvedRead : read(source)]);
      if (strict) {
        const reason = expected.sizeBytes !== expectedSizeBytes ? "APPROVED_SOURCE_SIZE_MISMATCH"
          : expected.sha256 !== expectedMediaSha256 ? "APPROVED_SOURCE_DIGEST_MISMATCH"
          : observed.sizeBytes !== expectedSizeBytes ? "SOURCE_SIZE_MISMATCH"
          : observed.sha256 !== expectedMediaSha256 ? "SOURCE_DIGEST_MISMATCH" : null;
        return { matched: !reason, approvalBound: !reason, method: "SHA256",
          approvedSha256: expected.sha256, sourceSha256: observed.sha256,
          approvedSizeBytes: expected.sizeBytes, sourceSizeBytes: observed.sizeBytes, checkedAt: now().toISOString(),
          ...(reason ? { sourceHost: source.hostname, reason } : {}) };
      }
      const sizeMatches = expectedSizeBytes == null || (Number.isSafeInteger(expectedSizeBytes) && expectedSizeBytes > 0 && expected.sizeBytes === expectedSizeBytes);
      const matched = sizeMatches && expected.sha256 === observed.sha256 && expected.sizeBytes === observed.sizeBytes;
      return { matched, approvalBound: false, method: "SHA256", approvedSha256: expected.sha256, sourceSha256: observed.sha256,
        approvedSizeBytes: expected.sizeBytes, sourceSizeBytes: observed.sizeBytes, checkedAt: now().toISOString(),
        ...(matched ? {} : { sourceHost: source.hostname, reason: sizeMatches ? "SOURCE_BYTES_DIFFER" : "APPROVED_SOURCE_SIZE_MISMATCH" }) };
    } catch (error) { return { matched: false, sourceHost: source.hostname, reason: FAILURE_REASONS.has(error.sourceProofReason) ? error.sourceProofReason : "SOURCE_REQUEST_FAILED" }; }
  };
}
