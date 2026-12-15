// Bind the measured cut to the same storage broker and review queue as /media-upload.
// Neither a content hash nor a staging receipt is clearance to send a draft.
import { createHash } from "node:crypto";
import { REVIEW_OBJECT_PREFIX } from "./hair-salon-asset.mjs";
import { buildReviewCaption, REVIEW_CAPTION_CHANNELS } from "./review-caption.mjs";
import { assertYoutubeShortsMetadata } from "./review-shorts-eligibility.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");
const origin = "https://www.blindboxai.com";
const digest = "b0e32a165e3198c31c80313478a8da28ea81ba86fbf3f850fabc3a93e2fd7b5f";
const path = "media/review/sha256-" + digest + ".mp4";
const videoUrl = REVIEW_OBJECT_PREFIX + path;
const run = "rv-" + sha(videoUrl).slice(0,16);
const title = "Pokémon Mew ex collector check | 152/128 vs 158/128";
const sizeBytes = 1485600;
const metadata = { width:1080, height:1920, durationSeconds:31.633 };

export function fieldNotesPreview() {
  const item = { research_run_id:run, video_url:videoUrl, title, vertical:"pokemon_tcg" };
  return REVIEW_CAPTION_CHANNELS.map(channel => buildReviewCaption(item,channel));
}

export function verifyTicket(ticket) {
  if (ticket?.path !== path || ticket.publicUrl !== videoUrl) throw Error("Review object mismatch");
  const url = new URL(ticket.signedUrl);
  const target = new URL(videoUrl.replace("/object/public/", "/object/upload/sign/"));
  if (url.origin !== target.origin || url.pathname !== target.pathname || url.username || url.password ||
      url.hash || url.searchParams.size !== 1 || !url.searchParams.get("token")) throw Error("Invalid upload ticket");
  return url;
}

export async function stageFieldNotes(bytes, code, fetchImpl = fetch) {
  if (!code?.trim()) throw Error("Private upload authorization required");
  if (!Buffer.isBuffer(bytes) || bytes.length !== sizeBytes || sha(bytes) !== digest) throw Error("Review cut mismatch");
  assertYoutubeShortsMetadata(metadata);
  fieldNotesPreview();
  const request = async (url, init) => {
    try {
      return await fetchImpl(url,{ ...init, redirect:"error", cache:"no-store", signal:AbortSignal.timeout(30000) });
    } catch { throw Error("Review transport failed. Reconcile before retrying."); }
  };
  const post = async (route,body) => {
    const response = await request(origin+route,{method:"POST",headers:{
      Authorization:"Bearer "+code,"Content-Type":"application/json",
    },body:JSON.stringify(body)});
    if (!response.ok) throw Error("Review request failed HTTP "+response.status);
    return response.json().catch(()=>{throw Error("Invalid review response");});
  };
  const ticket = await post("/api/media/free-upload-ticket",{path,sizeBytes});
  const signed = verifyTicket(ticket);
  const form = new FormData();
  form.append("cacheControl","3600");
  form.append("",new Blob([bytes],{type:"video/mp4"}),"review.mp4");
  const upload = await request(signed,{method:"PUT",headers:{"x-upsert":"false"},body:form});
  // Existing objects may be reused only after independent retrieval of every byte.
  if (!upload.ok && upload.status !== 409) throw Error("Upload unconfirmed. Reconcile storage before retrying.");
  const stored = await request(videoUrl,{method:"GET"});
  if (stored.status !== 200 || Number(stored.headers.get("content-length")) !== sizeBytes ||
      !/^video\/mp4\b/i.test(stored.headers.get("content-type")||"")) throw Error("Stored media unverified");
  const hash = createHash("sha256");
  let total = 0;
  for await (const part of stored.body) {
    total += part.length;
    if (total > sizeBytes) throw Error("Oversized stored media");
    hash.update(part);
  }
  if (total !== sizeBytes || hash.digest("hex") !== digest) throw Error("Stored media changed");
  const result = await post("/api/owner/stage-review",{videoUrl,title,sizeBytes,...metadata});
  // A timeout or malformed receipt may describe a pre-existing canonical row.
  // Owner DELETE records a rejection and removes storage. Never infer that
  // decision from a failed readback. Signed clearance is still mandatory.
  if (result?.state !== "READY_FOR_REVIEW" || result.approved !== false || result.videoUrl !== videoUrl ||
      result.title !== title || result.researchRunId !== run || result.campaignId !== "bb-"+run)
    throw Error("Review identity unconfirmed. Reconcile queue.");
  return { run, approved:false };
}
