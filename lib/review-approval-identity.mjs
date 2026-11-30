import { createHash } from "node:crypto";
import { DISCLOSURE } from "./video-pipeline.mjs";
import { reviewCaptionPreview, reviewPublicTitle } from "./review-caption.mjs";
import { ownProductPolicy, PRODUCTS } from "./review-own-product.mjs";

export const APPROVAL_SCHEMA_VERSION = 1;
export const APPROVAL_CHANNELS = Object.freeze(["youtube", "tiktok"]);
export const APPROVAL_AUDIENCES = new Set(["made_for_kids", "not_made_for_kids"]);
export const PROMOTION_MODES = new Set(["affiliate", "own_product", "none"]);

const RUN_ID_RE = /^rv-[a-f0-9]{16}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalizeValue(value[key])]),
    );
  }
  return value;
}

export function approvalIdentityDigest(snapshot) {
  const canonicalJson = JSON.stringify(canonicalizeValue(snapshot));
  return createHash("sha256").update(canonicalJson).digest("hex");
}

export function extractSha256FromVideoUrl(videoUrl) {
  try {
    const url = new URL(String(videoUrl ?? "").trim());
    const match = url.pathname.match(/\/media\/review\/sha256-([a-f0-9]{64})\.mp4$/);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

export function resolveTrustedMediaSha256(row, suppliedSha256 = "") {
  const fromRow = typeof row?.media_sha256 === "string" ? row.media_sha256.trim().toLowerCase() : "";
  const fromUrl = extractSha256FromVideoUrl(row?.video_url);
  const fromSupplied = typeof suppliedSha256 === "string" ? suppliedSha256.trim().toLowerCase() : "";

  for (const [label, val] of [["row.media_sha256", fromRow], ["videoUrl fingerprint", fromUrl], ["supplied mediaSha256", fromSupplied]]) {
    if (val && !SHA256_RE.test(val)) {
      throw new Error(`Invalid ${label} SHA-256`);
    }
  }
  if (fromRow && fromUrl && fromRow !== fromUrl) {
    throw new Error("Stored media SHA-256 does not match video URL fingerprint");
  }
  if (fromRow && fromSupplied && fromRow !== fromSupplied) {
    throw new Error("Supplied media SHA-256 does not match stored media SHA-256");
  }
  if (fromUrl && fromSupplied && fromUrl !== fromSupplied) {
    throw new Error("Supplied media SHA-256 does not match video URL fingerprint");
  }
  // URL naming and caller-supplied hashes are not proof of stored bytes.
  if (!fromRow) {
    throw new Error("Server-verified stored media SHA-256 is required");
  }
  const resolved = fromRow;
  if (!resolved) {
    throw new Error("Trusted media SHA-256 is required for immutable approval");
  }
  return resolved;
}

export function buildApprovalSnapshot({
  row,
  youtubeAudience,
  mediaSha256,
  promotionPolicy = ownProductPolicy,
  preview,
} = {}) {
  const researchRunId = String(row?.research_run_id ?? "").trim();
  if (!RUN_ID_RE.test(researchRunId)) {
    throw new Error("Exact research_run_id is required for approval");
  }
  const videoUrl = String(row?.video_url ?? "").trim();
  let parsedVideoUrl;
  try {
    parsedVideoUrl = new URL(videoUrl);
  } catch {
    throw new Error("Valid HTTPS video_url is required for approval");
  }
  if (parsedVideoUrl.protocol !== "https:") {
    throw new Error("video_url must use HTTPS");
  }
  const reviewedTitle = typeof row?.title === "string" ? row.title : "";
  if (!reviewedTitle.trim()) {
    throw new Error("Reviewed title is required for approval");
  }
  const vertical = String(row?.vertical ?? "").trim() || "other_collectible";
  const audience = String(youtubeAudience ?? "").trim();
  if (!APPROVAL_AUDIENCES.has(audience)) {
    throw new Error("Choose the YouTube audience before approval.");
  }
  const trustedSha = resolveTrustedMediaSha256(row, mediaSha256);

  const computedPreview = preview || reviewCaptionPreview(row, APPROVAL_CHANNELS, promotionPolicy);
  if (!Array.isArray(computedPreview) || computedPreview.length !== APPROVAL_CHANNELS.length) {
    throw new Error("Both YouTube and TikTok previews are required before approval");
  }

  const ownSample = promotionPolicy.forItem(row, "youtube");
  const ownProductId = ownSample ? ownSample.product : undefined;
  if (ownProductId && !Object.hasOwn(PRODUCTS, ownProductId)) {
    throw new Error("Unknown owned product selection");
  }

  const canonicalPublicTitle = reviewPublicTitle(row, promotionPolicy);
  if (!canonicalPublicTitle || !canonicalPublicTitle.trim()) {
    throw new Error("Canonical public title is required for approval");
  }

  const channels = {};
  for (const channel of APPROVAL_CHANNELS) {
    const matches = computedPreview.filter((entry) => entry?.channel === channel);
    if (matches.length !== 1 || matches[0]?.ok !== true) {
      throw new Error(matches[0]?.error || `${channel}: promotion preview is incomplete or blocked`);
    }
    const entry = matches[0];
    const mode = ownSample ? "own_product" : (entry.link ? "affiliate" : "none");
    if (!PROMOTION_MODES.has(mode)) {
      throw new Error(`${channel}: invalid promotion mode`);
    }
    if (mode !== "none") {
      if (typeof entry.link !== "string" || !entry.link.startsWith("https://")) {
        throw new Error(`${channel}: commercial promotion requires an HTTPS CTA link`);
      }
      if (typeof entry.caption !== "string" || !entry.caption.includes(entry.link)) {
        throw new Error(`${channel}: caption must include its exact CTA link`);
      }
      if (mode === "affiliate" && !entry.caption.includes(DISCLOSURE)) {
        throw new Error(`${channel}: affiliate caption must include the affiliate disclosure`);
      }
    }
    channels[channel] = {
      title: String(entry.title),
      link: mode === "none" ? null : String(entry.link),
      caption: String(entry.caption),
      landing: String(entry.landing),
      promotion_mode: mode,
      disclosure: mode === "affiliate" ? DISCLOSURE : null,
    };
  }

  const snapshot = {
    schema_version: APPROVAL_SCHEMA_VERSION,
    research_run_id: researchRunId,
    video_url: videoUrl,
    reviewed_title: reviewedTitle,
    canonical_public_title: canonicalPublicTitle,
    vertical,
    media_sha256: trustedSha,
    youtube_audience: audience,
    ...(ownProductId ? { own_product_id: ownProductId } : {}),
    channels,
  };
  const digest = approvalIdentityDigest(snapshot);
  return { snapshot, digest };
}

export function verifyApprovalSnapshot({
  snapshot,
  expectedDigest,
  row,
  youtubeAudience,
  promotionPolicy = ownProductPolicy,
} = {}) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new Error("Approval snapshot is missing");
  }
  if (snapshot.schema_version !== APPROVAL_SCHEMA_VERSION) {
    throw new Error("Unsupported approval snapshot schema version");
  }
  const computedDigest = approvalIdentityDigest(snapshot);
  if (typeof expectedDigest !== "string" || !SHA256_RE.test(expectedDigest)) {
    throw new Error("Persisted approval digest is required");
  }
  if (computedDigest !== expectedDigest) {
    throw new Error("Approval snapshot digest mismatch");
  }
  if (!row || !SHA256_RE.test(String(row.media_sha256 ?? ""))) {
    throw new Error("Server-verified row media SHA-256 is required");
  }
  if (row) {
    if (snapshot.research_run_id !== row.research_run_id) {
      throw new Error("Approval snapshot research_run_id mismatch");
    }
    if (snapshot.video_url !== row.video_url) {
      throw new Error("Approval snapshot video_url mismatch");
    }
    if (snapshot.reviewed_title !== row.title) {
      throw new Error("Approval snapshot reviewed_title mismatch");
    }
    if (row.media_sha256 && snapshot.media_sha256 !== row.media_sha256) {
      throw new Error("Approval snapshot media_sha256 mismatch");
    }
  }
  if (youtubeAudience && snapshot.youtube_audience !== youtubeAudience) {
    throw new Error("Approval snapshot youtube_audience mismatch");
  }
  if (row) {
    const rebuilt = buildApprovalSnapshot({
      row: { ...row, media_sha256: snapshot.media_sha256 },
      youtubeAudience: snapshot.youtube_audience,
      mediaSha256: snapshot.media_sha256,
      promotionPolicy,
    });
    if (rebuilt.digest !== computedDigest) {
      throw new Error("Approval snapshot no longer matches current promotion identity");
    }
  }
  return { valid: true, digest: computedDigest };
}
