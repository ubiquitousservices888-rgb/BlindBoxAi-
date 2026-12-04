import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.1.0";
import { createHash } from "node:crypto";
import { collectPaginatedRows, REVIEW_QUEUE_OVERFLOW_ERROR } from "../_shared/review-queue-pagination.mjs";
import { isPublicVideoTitle } from "../_shared/public-video-title.mjs";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });

const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_AUDIENCE = "blindboxai-review-publisher";
const GITHUB_REPOSITORY = "ubiquitousservices888-rgb/BlindBoxAi-";
const ALLOWED_GITHUB_WORKFLOWS = new Set([
  `${GITHUB_REPOSITORY}/.github/workflows/publish-approved-reviews.yml@refs/heads/main`,
  `${GITHUB_REPOSITORY}/.github/workflows/autonomous-video.yml@refs/heads/main`,
  `${GITHUB_REPOSITORY}/.github/workflows/hair-salon-owner-approval.yml@refs/heads/main`,
]);
const githubJwks = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
const OWNER_GATED_SUBJECT = `repo:${GITHUB_REPOSITORY}:environment:social-production`;
const OWNER_REVIEW_PAGE_SIZE = 1000;
const OWNER_REVIEW_MAX_PAGES = 50;

function cors() {
  return {
    "access-control-allow-origin": "https://www.blindboxai.com",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
  };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...cors() } });
}
function clean(value: unknown, max = 240) { return String(value ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function safeHttps(value: unknown) { try { const url = new URL(clean(value, 500)); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
function safePublicUrl(channel: string, value: unknown) {
  const raw = safeHttps(value);
  if (!raw) return null;
  const url = new URL(raw);
  if (url.port) return null;
  const host = url.hostname.toLowerCase();
  if (channel === "youtube") {
    if (!["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host)) return null;
    if (host === "youtu.be" && /^\/[A-Za-z0-9_-]{6,}(?:\/)?$/.test(url.pathname)) return url.toString();
    if (url.pathname === "/watch" && /^[A-Za-z0-9_-]{6,}$/.test(url.searchParams.get("v") || "")) return url.toString();
    if (/^\/(?:shorts|live)\/[A-Za-z0-9_-]{6,}(?:\/)?$/.test(url.pathname)) return url.toString();
    return null;
  }
  if (channel === "tiktok" && ["tiktok.com", "www.tiktok.com"].includes(host) && /^\/@[^/]+\/video\/\d+(?:\/)?$/.test(url.pathname)) {
    return url.toString();
  }
  if (channel === "twitter" && ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"].includes(host)) {
    if (/^\/(?:i\/web\/|[^/]+\/)status\/\d+(?:\/)?$/.test(url.pathname)) return url.toString();
  }
  if (channel === "linkedin" && ["linkedin.com", "www.linkedin.com"].includes(host) && !url.search && !url.hash &&
      /^\/feed\/update\/urn(?::|%3A)li(?::|%3A)(?:share|activity|ugcPost)(?::|%3A)\d{6,25}\/?$/i.test(url.pathname)) {
    return url.toString();
  }
  return null;
}
// Primary channels decide when a row is fully published. Add-on channels
// (LinkedIn) are posted afterwards, only for a video already verified live on
// a primary channel, and never change whether the row counts as published.
const PRIMARY_PUBLISH_CHANNELS = ["youtube", "tiktok"];
const ADDON_PUBLISH_CHANNELS = ["linkedin"];
function isAddOnChannel(channel: string) { return ADDON_PUBLISH_CHANNELS.includes(channel); }
function hasVerifiedPrimaryChannel(item: any) {
  const channels = Array.isArray(item?.published_channels) ? item.published_channels : [];
  const urls = item?.public_urls && typeof item.public_urls === "object" ? item.public_urls : {};
  return PRIMARY_PUBLISH_CHANNELS.some((value) => channels.includes(value) && Boolean(safePublicUrl(value, urls[value])));
}
const REVIEW_BUCKET = "blindboxai-review-videos";
const REVIEW_PATH_PREFIX = "media/review/";

function reviewStoragePath(value: unknown) {
  const raw = safeHttps(value);
  if (!raw) return null;
  const url = new URL(raw);
  const expectedHost = new URL(supabaseUrl).hostname.toLowerCase();
  if (url.hostname.toLowerCase() !== expectedHost || url.port) return null;
  const publicPrefix = `/storage/v1/object/public/${REVIEW_BUCKET}/`;
  if (!url.pathname.startsWith(publicPrefix)) return null;
  let path = "";
  try { path = decodeURIComponent(url.pathname.slice(publicPrefix.length)); } catch { return null; }
  if (!path.startsWith(REVIEW_PATH_PREFIX) || path.includes("..") || !/\.mp4$/i.test(path)) return null;
  return path;
}

function verticalFor(title: string) {
  const t = title.toLowerCase();
  if (/pokemon|pokémon|pikachu|charizard|mewtwo|umbreon|jigglypuff|turtwig/.test(t)) return "pokemon_tcg";
  if (/topps|panini|bowman|rookie|baseball|basketball|football|hockey|sports card/.test(t)) return "sports_cards";
  if (/magic|mtg|black lotus/.test(t)) return "magic_the_gathering";
  if (/labubu|pop mart|skullpanda|hirono|dimoo/.test(t)) return "pop_mart";
  return "other_collectible";
}
async function stagingAuthorized(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  try {
    const response = await fetch("https://www.blindboxai.com/api/owner/storage-auth", { method: "POST", headers: { Authorization: auth } });
    return response.ok;
  } catch { return false; }
}
async function ownerControlAuthorized(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  try {
    const response = await fetch("https://www.blindboxai.com/api/owner/control-auth", { method: "POST", headers: { Authorization: auth } });
    return response.ok;
  } catch { return false; }
}
function hasOwnerGate(payload: Record<string, unknown>) {
  return String(payload.environment || "") === "social-production" ||
    String(payload.sub || "") === OWNER_GATED_SUBJECT;
}

async function githubAuthorized(req: Request) {
  try {
    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token) return false;
    const { payload } = await jwtVerify(token, githubJwks, { issuer: GITHUB_ISSUER, audience: GITHUB_AUDIENCE });
    const workflowRef = String(payload.workflow_ref || "");
    if (payload.repository !== GITHUB_REPOSITORY || payload.ref !== "refs/heads/main" || !ALLOWED_GITHUB_WORKFLOWS.has(workflowRef)) return false;
    if (!hasOwnerGate(payload as Record<string, unknown>)) return false;
    if (workflowRef.endsWith("/autonomous-video.yml@refs/heads/main") && payload.event_name !== "workflow_dispatch") return false;
    if (workflowRef.endsWith("/hair-salon-owner-approval.yml@refs/heads/main") && payload.event_name !== "push") return false;
    return true;
  } catch { return false; }
}
const SHA256_RE = /^[a-f0-9]{64}$/;

async function stage(req: Request, body: any) {
  if (!await stagingAuthorized(req)) return json({ error: "Unauthorized" }, 401);
  const videoUrl = safeHttps(body?.videoUrl); const title = clean(body?.title, 120);
  const canonicalPublicTitle = clean(body?.canonicalPublicTitle || title, 120) || title;
  const selectedProduct = body?.selectedProduct ? clean(body.selectedProduct, 40) : null;
  if (selectedProduct && !["fake_check", "sports_card_bundle"].includes(selectedProduct)) {
    return json({ error: "Invalid or ambiguous product selection" }, 400);
  }
  const sizeBytes = Number(body?.sizeBytes || 0), durationSeconds = Number(body?.durationSeconds || 0), width = Number(body?.width || 0), height = Number(body?.height || 0);
  if (!videoUrl || !title || !Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 104857600 || ![durationSeconds,width,height].every((v) => Number.isFinite(v) && v > 0)) return json({ error: "Invalid review metadata" }, 400);
  const rawSuppliedSha = clean(body?.mediaSha256, 64).toLowerCase();
  if (rawSuppliedSha && !/^[a-f0-9]{64}$/.test(rawSuppliedSha)) return json({ error: "Invalid mediaSha256" }, 400);
  const shaMatch = videoUrl.match(/\/media\/review\/sha256-([a-f0-9]{64})\.mp4$/);
  const fromUrlSha = shaMatch ? shaMatch[1] : "";
  if (rawSuppliedSha && fromUrlSha && rawSuppliedSha !== fromUrlSha) return json({ error: "Media SHA-256 does not match fingerprinted URL" }, 400);
  // A caller-provided hash without a content-addressed storage URL is not trusted.
  const mediaSha256 = fromUrlSha || null;
  const researchRunId = `rv-${createHash("sha256").update(videoUrl).digest("hex").slice(0,16)}`;

  if (mediaSha256) {
    const { data: byHash, error: hashErr } = await db.from("review_video_queue")
      .select("research_run_id,status,title,video_url,media_sha256")
      .eq("media_sha256", mediaSha256)
      .neq("status", "rejected")
      .maybeSingle();
    if (hashErr) return json({ error: "Duplicate media check failed" }, 500);
    if (byHash) {
      if (byHash.status !== "ready_for_review") return json({ error: "Review row has already advanced beyond staging" }, 409);
      if (byHash.video_url !== videoUrl) {
        return json({ error: "Identical video media already exists in an active review identity", existingResearchRunId: byHash.research_run_id }, 409);
      }
      return json({ status: "staged_for_owner_review", state: "READY_FOR_REVIEW", approved: false, duplicate: true, videoUrl: byHash.video_url, title: byHash.title, researchRunId: byHash.research_run_id, mediaSha256, campaignId: `bb-${byHash.research_run_id}` });
    }
  }

  // Detect suspected re-encodes without deleting historical videos.
  let duplicateReviewStatus = "clear";
  let suspectedDuplicateOf = null;
  const reencodeQuery = db.from("review_video_queue")
    .select("research_run_id,title,size_bytes,duration_seconds,width,height,media_sha256,status");
  const candidates = typeof reencodeQuery?.in === "function"
    ? (await reencodeQuery
        .in("status", ["ready_for_review", "approved", "publishing", "published"])
        .eq("width", Math.round(width))
        .eq("height", Math.round(height))
        .limit(50))?.data
    : null;
  if (Array.isArray(candidates)) {
    const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const match = candidates.find((c) => {
      if (mediaSha256 && c.media_sha256 === mediaSha256) return false;
      const durDiff = Math.abs(Number(c.duration_seconds || 0) - durationSeconds);
      if (durDiff > 0.5) return false;
      const cTitle = String(c.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const sizeRatio = c.size_bytes ? Math.abs(Number(c.size_bytes) - sizeBytes) / Number(c.size_bytes) : 1;
      return (normTitle && cTitle === normTitle) || sizeRatio <= 0.05;
    });
    if (match) {
      duplicateReviewStatus = "suspected_reencode";
      suspectedDuplicateOf = match.research_run_id;
    }
  }

  const now = new Date().toISOString();
  // Atomic insert-or-ignore. Never mutate an existing approval/publishing record.
  const { data: inserted, error } = await db.from("review_video_queue").upsert(
    {
      research_run_id: researchRunId,
      video_url: videoUrl,
      title,
      canonical_public_title: canonicalPublicTitle,
      ...(mediaSha256 ? { media_sha256: mediaSha256 } : {}),
      ...(selectedProduct ? { selected_product: selectedProduct } : {}),
      duplicate_review_status: duplicateReviewStatus,
      suspected_duplicate_of: suspectedDuplicateOf,
      size_bytes: Math.round(sizeBytes),
      duration_seconds: durationSeconds,
      width: Math.round(width),
      height: Math.round(height),
      vertical: verticalFor(title),
      status: "ready_for_review",
      rejection_reason: null,
      rejected_at: null,
      last_error: null,
      updated_at: now,
    },
    { onConflict: "research_run_id", ignoreDuplicates: true },
  ).select("research_run_id");
  if (error) {
    if (error.code === "23505") return json({ error: "Identical video media already exists in the review queue" }, 409);
    return json({ error: "Unable to stage video" }, 500);
  }
  if (Array.isArray(inserted) && inserted.length > 0) {
    return json({
      status: duplicateReviewStatus === "suspected_reencode" ? "held_for_duplicate_review" : "staged_for_owner_review",
      state: duplicateReviewStatus === "suspected_reencode" ? "HELD_FOR_DUPLICATE_REVIEW" : "READY_FOR_REVIEW",
      approved: false,
      duplicate: false,
      suspectedReencode: duplicateReviewStatus === "suspected_reencode",
      suspectedDuplicateOf,
      videoUrl,
      title,
      canonicalPublicTitle,
      ...(mediaSha256 ? { mediaSha256 } : {}),
      researchRunId,
      campaignId: `bb-${researchRunId}`,
    });
  }
  const { data: canonical, error: canonicalError } = await db.from("review_video_queue")
    .select("status,title,video_url,media_sha256")
    .eq("research_run_id", researchRunId)
    .maybeSingle();
  if (canonicalError || !canonical) return json({ error: "Queue verification failed" }, 500);
  if (canonical.status !== "ready_for_review") return json({ error: "Review row has already advanced beyond staging" }, 409);
  if (canonical.video_url !== videoUrl || !canonical.title) return json({ error: "Canonical review identity mismatch" }, 409);
  return json({ status: "staged_for_owner_review", state: "READY_FOR_REVIEW", approved: false, duplicate: true, videoUrl: canonical.video_url, title: canonical.title, ...(canonical.media_sha256 ? { mediaSha256: canonical.media_sha256 } : {}), researchRunId, campaignId: `bb-${researchRunId}` });
}
async function listReady(req: Request, body: any) {
  if (!await ownerControlAuthorized(req)) return json({ error: "Unauthorized" }, 401);
  // Owner dashboard may also ask for approved-but-unpublished rows so it can
  // show them and re-launch publishing. Default stays ready_for_review only.
  const statuses = body?.includeApproved === true ? ["ready_for_review", "approved"] : ["ready_for_review"];
  try {
    const items = await collectPaginatedRows({
      pageSize: OWNER_REVIEW_PAGE_SIZE,
      maxPages: OWNER_REVIEW_MAX_PAGES,
      fetchPage: async (from, to) => {
        const { data, error } = await db.from("review_video_queue")
          .select("research_run_id,video_url,title,canonical_public_title,selected_product,media_sha256,youtube_audience,approval_digest,duplicate_review_status,suspected_duplicate_of,vertical,size_bytes,duration_seconds,width,height,status,approved_at,created_at,updated_at,last_error")
          .in("status", statuses)
          .order("created_at", { ascending: false })
          .range(from, to);
        if (error) throw new Error("Queue lookup failed");
        return Array.isArray(data) ? data : [];
      },
    });
    return json({ ok: true, items });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === REVIEW_QUEUE_OVERFLOW_ERROR) return json({ error: REVIEW_QUEUE_OVERFLOW_ERROR }, 503);
    return json({ error: "Queue lookup failed" }, 500);
  }
}
async function approve(req: Request, body: any) {
  if (!await ownerControlAuthorized(req)) return json({ error: "Unauthorized" }, 401);
  const researchRunId = clean(body?.researchRunId, 40);
  const videoUrl = safeHttps(body?.videoUrl);
  const reviewedTitle = typeof body?.reviewedTitle === "string" ? body.reviewedTitle : "";
  const canonicalPublicTitle = clean(body?.canonicalPublicTitle, 120);
  const youtubeAudience = clean(body?.youtubeAudience, 32);
  const mediaSha256 = clean(body?.mediaSha256, 64).toLowerCase();
  const approvalDigest = clean(body?.approvalDigest, 64).toLowerCase();
  const approvalSnapshot = body?.approvalSnapshot;
  const ownProductId = body?.ownProductId ? clean(body.ownProductId, 40) : null;

  if (
    !/^rv-[a-f0-9]{16}$/.test(researchRunId) ||
    !videoUrl ||
    !reviewedTitle ||
    !canonicalPublicTitle ||
    !["made_for_kids", "not_made_for_kids"].includes(youtubeAudience) ||
    !SHA256_RE.test(mediaSha256) ||
    !SHA256_RE.test(approvalDigest) ||
    !approvalSnapshot || typeof approvalSnapshot !== "object" || Array.isArray(approvalSnapshot) ||
    approvalSnapshot.research_run_id !== researchRunId ||
    approvalSnapshot.video_url !== videoUrl ||
    approvalSnapshot.reviewed_title !== reviewedTitle ||
    approvalSnapshot.media_sha256 !== mediaSha256 ||
    approvalSnapshot.youtube_audience !== youtubeAudience
  ) {
    return json({ error: "Complete immutable approval identity is required" }, 400);
  }

  // Cryptographically bind the complete snapshot, not just selected top-level fields.
  const canonicalizeApproval = (value: any): any => Array.isArray(value)
    ? value.map(canonicalizeApproval)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeApproval(value[key])]))
      : value;
  const encodedApproval = new TextEncoder().encode(JSON.stringify(canonicalizeApproval(approvalSnapshot)));
  const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encodedApproval));
  const verifiedDigest = Array.from(digestBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (verifiedDigest !== approvalDigest || approvalSnapshot.schema_version !== 1 ||
      approvalSnapshot.canonical_public_title !== canonicalPublicTitle ||
      (approvalSnapshot.own_product_id || null) !== ownProductId ||
      !approvalSnapshot.channels?.youtube || !approvalSnapshot.channels?.tiktok) {
    return json({ error: "Approval digest or complete snapshot mismatch" }, 409);
  }

  const now = new Date().toISOString();
  const { data, error } = await db.from("review_video_queue")
    .update({
      status: "approved",
      approved_at: now,
      updated_at: now,
      last_error: null,
      media_sha256: mediaSha256,
      canonical_public_title: canonicalPublicTitle,
      youtube_audience: youtubeAudience,
      ...(ownProductId ? { selected_product: ownProductId } : {}),
      approval_snapshot: approvalSnapshot,
      approval_digest: approvalDigest,
    })
    .eq("research_run_id", researchRunId)
    .eq("video_url", videoUrl)
    .eq("title", reviewedTitle)
    .eq("status", "ready_for_review")
    .neq("duplicate_review_status", "suspected_reencode")
    .select("research_run_id,video_url,title,canonical_public_title,selected_product,media_sha256,youtube_audience,approval_digest,vertical")
    .maybeSingle();
  if (error) return json({ error: "Approval failed" }, 500);
  if (!data) {
    const { data: existing, error: existingError } = await db.from("review_video_queue")
      .select("research_run_id,video_url,title,canonical_public_title,selected_product,media_sha256,youtube_audience,approval_digest,duplicate_review_status,vertical,status,approved_at")
      .eq("research_run_id", researchRunId)
      .maybeSingle();
    if (existingError) return json({ error: "Approval lookup failed" }, 500);
    if (existing?.duplicate_review_status === "suspected_reencode") {
      return json({ error: "Video is held as a suspected re-encode; resolve duplicate hold before approving" }, 409);
    }
    if (existing?.status === "approved" && existing.approved_at) {
      if (
        existing.video_url !== videoUrl ||
        existing.title !== reviewedTitle ||
        (existing.approval_digest && existing.approval_digest !== approvalDigest)
      ) {
        return json({ error: "Approval identity conflict on already-approved video" }, 409);
      }
      return json({
        ok: true,
        state: "APPROVED",
        research_run_id: existing.research_run_id,
        video_url: existing.video_url,
        title: existing.title,
        canonical_public_title: existing.canonical_public_title,
        approval_digest: existing.approval_digest || approvalDigest,
        vertical: existing.vertical,
        idempotent: true,
      });
    }
    return json({ error: "Video is not waiting for approval or identity changed" }, 409);
  }
  return json({ ok: true, state: "APPROVED", ...data, idempotent: false });
}
async function reject(req: Request, body: any) {
  if (!await ownerControlAuthorized(req)) return json({ error: "Unauthorized" }, 401);
  const researchRunId = clean(body?.researchRunId, 40);
  const reason = clean(body?.reason, 32).toLowerCase();
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);
  if (!["duplicate","owner_rejected","test"].includes(reason)) return json({ error: "Invalid rejection reason" }, 400);
  const now = new Date().toISOString();
  const { data, error } = await db.from("review_video_queue")
    .update({ status: "rejected", rejection_reason: reason, rejected_at: now, publishing_at: null, updated_at: now, last_error: null })
    .eq("research_run_id", researchRunId)
    .in("status", ["ready_for_review","approved"])
    .select("research_run_id,title,status,rejection_reason,rejected_at")
    .maybeSingle();
  if (error) return json({ error: "Rejection failed" }, 500);
  if (!data) return json({ error: "Video is not rejectable" }, 409);
  return json({ ok: true, item: data });
}

async function deleteReview(req: Request, body: any) {
  if (!await ownerControlAuthorized(req)) return json({ error: "Unauthorized" }, 401);
  const researchRunId = clean(body?.researchRunId, 40);
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);

  const { data: current, error: readError } = await db.from("review_video_queue")
    .select("research_run_id,video_url,title,status")
    .eq("research_run_id", researchRunId)
    .eq("status", "ready_for_review")
    .maybeSingle();
  if (readError) return json({ error: "Queue lookup failed" }, 500);
  if (!current) return json({ error: "Video is not waiting for review" }, 409);

  const storagePath = reviewStoragePath(current.video_url);
  if (!storagePath) return json({ error: "Review media URL is outside the approved storage namespace" }, 409);

  const now = new Date().toISOString();
  const { data: rejected, error: rejectError } = await db.from("review_video_queue")
    .update({
      status: "rejected",
      rejection_reason: "owner_rejected",
      rejected_at: now,
      publishing_at: null,
      updated_at: now,
      last_error: null,
    })
    .eq("research_run_id", researchRunId)
    .eq("status", "ready_for_review")
    .select("research_run_id,title,status,rejection_reason,rejected_at")
    .maybeSingle();
  if (rejectError) return json({ error: "Queue deletion failed" }, 500);
  if (!rejected) return json({ error: "Video is no longer waiting for review" }, 409);

  const { error: storageError } = await db.storage.from(REVIEW_BUCKET).remove([storagePath]);
  if (storageError) {
    await db.from("review_video_queue")
      .update({ last_error: "Owner deletion removed the queue item, but storage cleanup failed", updated_at: new Date().toISOString() })
      .eq("research_run_id", researchRunId);
    return json({ error: "Video was removed from the review queue, but media cleanup failed", item: rejected }, 502);
  }

  return json({ ok: true, deleted: true, item: rejected });
}

function requestedPublishChannel(body: any) {
  const channel = clean(body?.channel, 32).toLowerCase();
  if (!channel) return "";
  if (!/^[a-z0-9_-]{2,32}$/.test(channel)) throw new Error("Invalid publish channel");
  return channel;
}
function requestedResearchRunId(body: any) {
  const researchRunId = String(body?.researchRunId ?? "");
  if (!researchRunId) return "";
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) throw new Error("Invalid researchRunId");
  return researchRunId;
}

const STALE_PUBLISHING_LEASE_MS = 45 * 60 * 1000;
function claimableStatusFilter(channel = "") {
  const cutoff = new Date(Date.now() - STALE_PUBLISHING_LEASE_MS).toISOString();
  const base = `status.eq.approved,and(status.eq.publishing,publishing_at.lt."${cutoff}")`;
  // An add-on post may follow a row that is already fully published.
  return isAddOnChannel(channel) ? `${base},status.eq.published` : base;
}

async function nextApprovedForChannel(channel: string, researchRunId = "") {
  // Add-on posts are sent only for one exact, owner-named row, so they never
  // scan the queue (and never miss a row beyond the scan window).
  if (isAddOnChannel(channel) && !researchRunId) return null;
  let query = db.from("review_video_queue")
    .select("research_run_id,video_url,title,canonical_public_title,selected_product,media_sha256,youtube_audience,approval_snapshot,approval_digest,vertical,published_channels,buffer_post_ids,public_urls")
    .or(claimableStatusFilter(channel))
    .order("approved_at", { ascending: true });
  if (researchRunId) query = query.eq("research_run_id", researchRunId);
  const { data, error } = await query.limit(researchRunId ? 1 : 100);
  if (error) throw error;
  return (data || []).find((item: any) => {
    if (!channel) return true;
    const channels = Array.isArray(item.published_channels) ? item.published_channels : [];
    const urls = item.public_urls && typeof item.public_urls === "object" ? item.public_urls : {};
    if (isAddOnChannel(channel) && !hasVerifiedPrimaryChannel(item)) return false;
    return !channels.includes(channel) || !safePublicUrl(channel, urls[channel]);
  }) || null;
}

async function peek(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  let channel = "", researchRunId = "";
  try { channel = requestedPublishChannel(body); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid publish channel" }, 400); }
  try { researchRunId = requestedResearchRunId(body); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid researchRunId" }, 400); }
  try {
    const item = await nextApprovedForChannel(channel, researchRunId);
    return json({ ok: true, item });
  } catch {
    return json({ error: "Queue lookup failed" }, 500);
  }
}

async function claim(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  let channel = "", researchRunId = "";
  try { channel = requestedPublishChannel(body); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid publish channel" }, 400); }
  try { researchRunId = requestedResearchRunId(body); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid researchRunId" }, 400); }
  let item: any;
  try { item = await nextApprovedForChannel(channel, researchRunId); }
  catch { return json({ error: "Queue lookup failed" }, 500); }
  if (!item) return json({ ok: true, item: null });
  const now = new Date().toISOString();
  const { data: claimed, error: claimError } = await db.from("review_video_queue")
    .update({ status: "publishing", publishing_at: now, updated_at: now })
    .eq("research_run_id", item.research_run_id)
    .or(claimableStatusFilter(channel))
    .select("research_run_id,video_url,title,canonical_public_title,selected_product,media_sha256,youtube_audience,approval_snapshot,approval_digest,vertical,published_channels,buffer_post_ids,public_urls,publishing_at")
    .maybeSingle();
  if (claimError) return json({ error: "Queue claim failed" }, 500);
  return json({ ok: true, item: claimed || null });
}
async function repairTitle(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  const researchRunId = clean(body?.researchRunId, 40);
  const leaseToken = leaseTokenFrom(body);
  const title = clean(body?.title, 100);
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);
  if (!leaseToken) return json({ error: "Invalid lease token" }, 400);
  if (!isPublicVideoTitle(title)) return json({ error: "Invalid repaired public title" }, 400);

  const { data, error } = await db.from("review_video_queue")
    .update({ title, canonical_public_title: title, updated_at: new Date().toISOString(), last_error: null })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .select("research_run_id,title,status,publishing_at")
    .maybeSingle();
  if (error) return json({ error: "Queue title repair failed" }, 500);
  if (!data) return json({ error: "Queue title repair lost its publishing lease" }, 409);
  return json({ ok: true, item: data });
}
function leaseTokenFrom(body: any) {
  const token = clean(body?.leaseToken, 40);
  return token && !Number.isNaN(Date.parse(token)) ? token : "";
}
async function recordSubmission(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  const researchRunId = clean(body?.researchRunId, 40);
  const channel = clean(body?.channel, 32).toLowerCase();
  const externalId = clean(body?.externalId, 200);
  const leaseToken = leaseTokenFrom(body);
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId) || !["youtube", "tiktok", "linkedin"].includes(channel) ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(externalId) || !leaseToken) {
    return json({ error: "Invalid submission receipt" }, 400);
  }
  const { data: current, error: readError } = await db.from("review_video_queue")
    .select("buffer_post_ids")
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .maybeSingle();
  if (readError) return json({ error: "Queue submission lookup failed" }, 500);
  if (!current) return json({ error: "Queue submission lost its publishing lease" }, 409);
  const prior = current.buffer_post_ids && typeof current.buffer_post_ids === "object" ? current.buffer_post_ids : {};
  if (prior[channel]) {
    if (prior[channel] !== externalId) return json({ error: "Conflicting Buffer submission receipt" }, 409);
    return json({ ok: true, idempotent: true });
  }
  // CAS the whole receipt map as well as the lease so concurrent checkpoints
  // cannot lose another channel's ID. This never marks a channel published.
  const { data, error } = await db.from("review_video_queue")
    .update({ buffer_post_ids: { ...prior, [channel]: externalId }, updated_at: new Date().toISOString() })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .eq("buffer_post_ids", JSON.stringify(prior))
    .select("research_run_id")
    .maybeSingle();
  if (error) return json({ error: "Queue submission checkpoint failed" }, 500);
  if (!data) return json({ error: "Queue submission lost its publishing lease or receipt changed" }, 409);
  return json({ ok: true, idempotent: false });
}
async function recordChannel(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  const researchRunId = clean(body?.researchRunId, 40);
  const channel = clean(body?.channel, 32).toLowerCase();
  const externalId = clean(body?.externalId, 200);
  const publicUrl = safePublicUrl(channel, body?.publicUrl);
  const targetChannels = [...new Set((Array.isArray(body?.targetChannels) ? body.targetChannels : [])
    .map((value: unknown) => clean(value, 32).toLowerCase())
    .filter((value: string) => /^[a-z0-9_-]{2,32}$/.test(value)))];
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);
  const leaseToken = leaseTokenFrom(body);
  if (!leaseToken) return json({ error: "Invalid lease token" }, 400);
  if (!/^[a-z0-9_-]{2,32}$/.test(channel) || !externalId || !publicUrl) return json({ error: "Invalid verified channel publication" }, 400);
  if (!targetChannels.length || targetChannels.some((value: string) => !PRIMARY_PUBLISH_CHANNELS.includes(value)) ||
      (!targetChannels.includes(channel) && !isAddOnChannel(channel))) {
    return json({ error: "Invalid target channel set" }, 400);
  }

  const { data: current, error: readError } = await db.from("review_video_queue")
    .select("published_channels,buffer_post_ids,public_urls,published_at")
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .maybeSingle();
  if (readError) return json({ error: "Queue lookup failed" }, 500);
  if (!current) return json({ error: "Queue item is not currently publishing" }, 409);
  if (current.buffer_post_ids?.[channel] && current.buffer_post_ids[channel] !== externalId) {
    return json({ error: "Verified channel conflicts with its submission receipt" }, 409);
  }
  if (isAddOnChannel(channel) && !hasVerifiedPrimaryChannel(current)) {
    return json({ error: "Add-on channel requires a verified primary channel first" }, 409);
  }

  const publishedChannels = [...new Set([...(Array.isArray(current.published_channels) ? current.published_channels : []), channel])];
  const bufferPostIds = { ...(current.buffer_post_ids && typeof current.buffer_post_ids === "object" ? current.buffer_post_ids : {}), [channel]: externalId };
  const publicUrls = { ...(current.public_urls && typeof current.public_urls === "object" ? current.public_urls : {}), [channel]: publicUrl };
  const wasPublished = Boolean(current.published_at);
  const allDone = wasPublished || targetChannels.every((value: string) =>
    publishedChannels.includes(value) && Boolean(safePublicUrl(value, publicUrls[value]))
  );
  const now = new Date().toISOString();
  const patch = allDone
    ? { status: "published", published_channels: publishedChannels, buffer_post_ids: bufferPostIds, public_urls: publicUrls, published_at: current.published_at || now, updated_at: now, last_error: null }
    : { status: "publishing", published_channels: publishedChannels, buffer_post_ids: bufferPostIds, public_urls: publicUrls, publishing_at: leaseToken, updated_at: now, last_error: null };

  const { data, error } = await db.from("review_video_queue")
    .update(patch)
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .select("research_run_id,video_url,title,vertical,status,published_channels,buffer_post_ids,public_urls")
    .maybeSingle();
  if (error) return json({ error: "Queue channel update failed" }, 500);
  if (!data) return json({ error: "Queue channel update lost its publishing lease" }, 409);
  return json({ ok: true, item: data, complete: allDone });
}

async function release(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  const researchRunId = clean(body?.researchRunId, 40);
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);
  const leaseToken = leaseTokenFrom(body);
  if (!leaseToken) return json({ error: "Invalid lease token" }, 400);
  // A row that was already fully published (an add-on attempt) goes back to
  // published; anything else reopens as approved for a safe retry.
  const now = new Date().toISOString();
  const lastError = clean(body?.error, 500) || "Public post verification pending";
  const restored = await db.from("review_video_queue")
    .update({ status: "published", publishing_at: null, updated_at: now, last_error: lastError })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .not("published_at", "is", null);
  if (restored.error) return json({ error: "Queue release failed" }, 500);
  const { error } = await db.from("review_video_queue")
    .update({
      status: "approved",
      publishing_at: null,
      updated_at: now,
      last_error: lastError,
    })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .is("published_at", null);
  if (error) return json({ error: "Queue release failed" }, 500);
  return json({ ok: true });
}

async function complete(req: Request, body: any) {
  if (!await githubAuthorized(req)) return json({ error: "GitHub publisher authorization required" }, 403);
  const researchRunId = clean(body?.researchRunId, 40);
  if (!/^rv-[a-f0-9]{16}$/.test(researchRunId)) return json({ error: "Invalid researchRunId" }, 400);
  const leaseToken = leaseTokenFrom(body);
  if (!leaseToken) return json({ error: "Invalid lease token" }, 400);
  if (body?.success === true) {
    return json({ error: "Verified channel URLs must be recorded with record_channel" }, 409);
  }
  // A row that was already fully published (an add-on attempt) goes back to
  // published; anything else reopens as approved for a safe retry.
  const now = new Date().toISOString();
  const lastError = clean(body?.error, 500) || "Publish failed; row reopened for safe retry";
  const restored = await db.from("review_video_queue")
    .update({ status: "published", publishing_at: null, updated_at: now, last_error: lastError })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .not("published_at", "is", null);
  if (restored.error) return json({ error: "Queue update failed" }, 500);
  const { error } = await db.from("review_video_queue")
    .update({
      status: "approved",
      publishing_at: null,
      updated_at: now,
      last_error: lastError,
    })
    .eq("research_run_id", researchRunId)
    .eq("status", "publishing")
    .eq("publishing_at", leaseToken)
    .is("published_at", null);
  if (error) return json({ error: "Queue update failed" }, 500);
  return json({ ok: true });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body: any; try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const action = clean(body?.action, 30);
  if (action === "stage") return stage(req, body);
  if (action === "list") return listReady(req, body);
  if (action === "approve") return approve(req, body);
  if (action === "reject") return reject(req, body);
  if (action === "delete") return deleteReview(req, body);
  if (action === "peek") return peek(req, body);
  if (action === "claim") return claim(req, body);
  if (action === "repair_title") return repairTitle(req, body);
  if (action === "record_submission") return recordSubmission(req, body);
  if (action === "record_channel") return recordChannel(req, body);
  if (action === "release") return release(req, body);
  if (action === "complete") return complete(req, body);
  return json({ error: "Unknown action" }, 400);
});
