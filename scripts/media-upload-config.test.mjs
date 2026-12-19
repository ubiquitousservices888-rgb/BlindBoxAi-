import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("../app/api/media/upload/route.js", import.meta.url), "utf8");
const form = readFileSync(new URL("../app/media-upload/MediaUploadForm.jsx", import.meta.url), "utf8");

test("mobile upload authorization lasts well beyond the former 10-minute window", () => {
  assert.match(route, /CLIENT_TOKEN_TTL_MS\s*=\s*2\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
  assert.doesNotMatch(route, /Date\.now\(\)\s*\+\s*10\s*\*\s*60\s*\*\s*1000/);
});

test("mobile uploader uses owner-authenticated signed storage for approved video sizes", () => {
  assert.match(form, /free-upload-ticket/);
  assert.match(form, /MAX_VIDEO_SIZE\s*=\s*100\s*\*\s*1024\s*\*\s*1024/);
  assert.match(form, /xhr\.open\("PUT",\s*signedUrl/);
  assert.match(form, /xhr\.setRequestHeader\("x-upsert",\s*"false"\)/);
  assert.match(form, /new FormData\(\)/);
  assert.match(form, /signedUrl/);
  assert.match(form, /publicUrl/);
});

test("mobile uploader has timeout, progress, and explicit completion state", () => {
  assert.match(form, /MOBILE_UPLOAD_TIMEOUT_MS\s*=\s*30\s*\*\s*60\s*\*\s*1000/);
  assert.match(form, /xhr\.timeout\s*=\s*MOBILE_UPLOAD_TIMEOUT_MS/);
  assert.match(form, /xhr\.ontimeout/);
  assert.match(form, /xhr\.upload\.onprogress/);
  assert.match(form, /setStatus\("complete"\)/);
  assert.match(form, /Finalizing public video URL/);
  assert.match(form, /Public MP4 ready/);
});

import { captionDraft, checkReceipt, cutIdentity, intervals, subtitles } from "../lib/mobile-cut.mjs";
import { subject, preview } from "../lib/mobile-offer.mjs";
import { REVIEW_OBJECT_PREFIX } from "../lib/hair-salon-asset.mjs";

test("speech edits retain cue boundaries and reject guessed or overlapping timestamps",()=>{
  const srt=captionDraft([{text:"Check",timestamp:[1,1.5]},{text:"the print",timestamp:[1.6,2]},
    {text:"Tax",timestamp:[5,6]}],7);
  const cues=subtitles(srt,7);
  assert.equal(cues[0].text,"Check the print");
  assert.equal(intervals(cues,7).length,2);
  assert.throws(()=>captionDraft([{text:"Unaligned",timestamp:[1,null]}],7));
  for (const bad of ["",srt+srt,srt.replace("05,000","01,000"),srt.replace("Tax","https://example.org")])
    assert.throws(()=>subtitles(bad,7));
});

test("subject conflicts, unverified books and cards cannot borrow a series destination",()=>{
  const title="Labubu Hair Salon";
  assert.equal(subject(title,"").path,"/series/labubu-the-monsters-hair-salon");
  for (const value of ["Unknown","Bell County Arrowhead book","Pokémon trading cards",title+" baseball cards",
    title+" display case",title+" Smiski series 1", title+" Bell County Arrowheads"]) {
    const plan=preview({title:value,transcript:"",hash:"a".repeat(64)},"5339000000");
    assert.ok(plan.reason && plan.channels.every(c=>!c.url));
  }
  assert.throws(()=>preview({title,transcript:"",hash:"bad"},"5339000000"));
  assert.equal(preview({title,transcript:"",hash:"a".repeat(64)},"").channels[0].url,null);
});

test("edited bytes bind campaign, attribution and an unapproved review receipt",async()=>{
  const id=await cutIdentity(new Blob(["disposable"]),REVIEW_OBJECT_PREFIX);
  const title="Labubu Hair Salon";
  const plan=preview({title,transcript:"",hash:id.hash},"5339000000");
  assert.equal(plan.run,id.run);
  assert.match(plan.reason,/assignment/);
  for (const row of plan.channels) {
    assert.equal(new URL(row.url).searchParams.get("source"),row.service);
    assert.equal(new URL(row.url).searchParams.get("campaign"),"bb-"+id.run);
    assert.match(row.caption,/#ad/);
  }
  const receipt={approved:false,state:"READY_FOR_REVIEW",title,videoUrl:id.url,researchRunId:id.run,campaignId:"bb-"+id.run};
  checkReceipt(receipt,id,title);
  for (const patch of [{approved:true},{state:"sent"},{title:"replacement"},{videoUrl:id.url+"?"},{campaignId:"wrong"},{researchRunId:"wrong"}])
    assert.throws(()=>checkReceipt({...receipt,...patch},id,title));
});

import { verifyHostedEdit, digest, ensureEditedUpload } from "../lib/mobile-cut.mjs";
test("stored edited bytes must match before staging",async()=>{
  const bytes=new TextEncoder().encode("clip");
  const hash=await digest(bytes);
  const reply=value=>new Response(value,{headers:{"Content-Type":"video/mp4","Content-Length":"4"}});
  await verifyHostedEdit(reply(bytes),hash,4);
  for (const value of ["Clip","cl","extra"])
    await assert.rejects(verifyHostedEdit(reply(value),hash,4));
  await assert.rejects(verifyHostedEdit(new Response(bytes),hash,4));
});

import { containsLink, disclosureLines } from "../lib/mobile-cut.mjs";
import { buildReviewCaption } from "../lib/review-caption.mjs";
import { HAIR_SALON_TITLE,HAIR_SALON_SHA256 } from "../lib/hair-salon-asset.mjs";
import { POST as previewRoute } from "../app/api/media/edit-preview/route.js";

test("captions reject bare domains, regressing timestamps and unreadable disclosures",()=>{
  for(const link of ["amazon.com/dp/123","foo.example.org","visit TEST.co.uk!"]) {
    assert.ok(containsLink(link));
    assert.throws(()=>subtitles("00:00:00,000 --> 00:00:03,000\n"+link,4));
    assert.throws(()=>preview({title:link,transcript:"",hash:"b".repeat(64)}));
  }
  assert.equal(containsLink("Price $18.99. Compare."),false);
  for (const timestamp of [[0,2],[1.1,1.2],[2,2]])
    assert.throws(()=>captionDraft([{text:"first",timestamp:[1,1.5]},{text:"second",timestamp}],4));
  assert.throws(()=>disclosureLines("missing"));
  assert.throws(()=>disclosureLines("x".repeat(50)));
  assert.equal(subtitles(captionDraft([{text:"Hello",timestamp:[0,4]}],3.5),3.5)[0].end,3.5);
});

test("canonical series alias preserves the exact asset rule and rejects unrelated figure families",()=>{
  const props={title:HAIR_SALON_TITLE,transcript:"",hash:HAIR_SALON_SHA256};
  const plan = preview(props,"5339000000");
  assert.equal(plan.reason,null);
  const item = {video_url: REVIEW_OBJECT_PREFIX + "media/review/sha256-" + props.hash + ".mp4",
    research_run_id: plan.run, title: props.title, vertical: "other_collectible"};
  for (const row of plan.channels) {
    const canonical = buildReviewCaption(item,row.service);
    assert.equal(typeof row.caption,"string");
    assert.equal(row.caption,canonical.caption);
    assert.equal(row.url,canonical.trackedCta);
    assert.match(row.caption,/#ad/);
  }
  assert.ok(preview({...props,hash:"a".repeat(64)},"5339000000").reason);
  for(const other of ["Smiski","Sonny Angel","Hirono"])
    assert.ok(subject(HAIR_SALON_TITLE,other).hold);
});

test("preview authenticates both code types, rejects bad metadata and exposes only jointly verified accounts",async t=>{
  const org="a".repeat(24),yt="b".repeat(24),tt="c".repeat(24);
  const serviceId="UC"+"X".repeat(22),externalLink="https://tiktok.com/@fixture";
  const env={OWNER_CONTROL_CODE:"owner-fixture",EVIDENCE_UPLOAD_CODE:"upload-fixture",
    NEXT_PUBLIC_EPN_CAMPID:"  5339000000  ",
    BLINDBOX_NATIVE_BUFFER_ORGANIZATION_ID:org,BLINDBOX_NATIVE_YOUTUBE_ID:yt,
    BLINDBOX_NATIVE_TIKTOK_ID:tt,BLINDBOX_NATIVE_YOUTUBE_CHANNEL:serviceId,
    BLINDBOX_NATIVE_TIKTOK_PROFILE:externalLink,BLINDBOX_NATIVE_BUFFER_TOKEN:"disposable"};
  for (const [key,value] of Object.entries(env)) {
    const was=process.env[key];
    t.after(()=>{if(was===undefined)delete process.env[key];else process.env[key]=was;});
    process.env[key]=value;
  }
  const flags={isLocked:false,isDisconnected:false,allowedActions:["viewChannel","readUpdates"]};
  const channels=[{id:yt,service:"youtube",serviceId,...flags},{id:tt,service:"tiktok",externalLink,...flags}];
  const calls=t.mock.method(globalThis,"fetch",async(_url,options)=>{
    const {query}=JSON.parse(options.body);
    if(!query.startsWith("query ")) throw Error("Unexpected mutation");
    return Response.json({data:{account:{organizations:[{id:org}]},channels}});
  });
  const request=(code,title="Labubu Hair Salon")=>previewRoute(new Request("http://localhost/api/media/edit-preview",{
    method:"POST",headers:{Authorization:"Bearer "+code},body:JSON.stringify({hash:"e".repeat(64),title,transcript:""})}));
  assert.equal((await request("wrong")).status,401);
  assert.equal((await request("owner-fixture","amazon.com")).status,400);
  assert.equal(calls.mock.callCount(),0);
  for (const code of ["owner-fixture","upload-fixture"]) {
    const response=await request(code);
    assert.match(response.headers.get("Cache-Control"),/no-store/);
    const body = await response.json();
    assert.deepEqual(body.accounts,{youtube:serviceId,tiktok:externalLink});
    assert.ok(body.channels.every(row=>typeof row.caption==="string" && row.url));
    assert.match(body.reason,/assignment/);
  }
  channels[1].isDisconnected=true;
  assert.equal((await (await request("owner-fixture")).json()).accounts,null);
});


test("edited upload reconciles lost PUT before retry and verifies bytes before staging", async () => {
  const bytes = new TextEncoder().encode("clip");
  const hash = await digest(bytes);
  let exists = false, unavailable = false, puts = 0, stages = 0;
  const url = "https://fixture.invalid/media/review/sha256-" + hash + ".mp4";
  const fetchImpl = async (target, options) => {
    assert.equal(target, url);
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    if (unavailable) {
      unavailable = false;
      return new Response(null, {status: 503});
    }
    return new Response(null, {status: exists ? 200 : 404});
  };
  const put = async () => {
    puts++;
    exists = true;
    unavailable = true;
    throw Error("PUT response lost");
  };
  const submit = () => ensureEditedUpload({url, put, fetchImpl});
  await assert.rejects(submit(), /PUT response lost/);
  assert.equal(puts, 1);
  await submit(); // Matching identity exists: never issue another PUT.
  assert.equal(puts, 1);
  const stage = async (value) => {
    await verifyHostedEdit(new Response(value, {headers:{
      "Content-Type":"video/mp4", "Content-Length":"4"
    }}), hash, 4);
    stages++;
  };
  await assert.rejects(stage("Clip"), /Stored video differs/);
  await assert.rejects(stage("Clip"), /Stored video differs/);
  assert.equal(stages, 0);
  await stage(bytes);
  assert.equal(stages, 1);
  assert.equal(puts, 1);
});

test("edited storage upload requires definitive absence, without retrying unknown or redirected probes", async () => {
  let puts = 0;
  const put = async () => { puts++; };
  const url = "https://fixture.invalid/clip.mp4";
  for (const response of [
    {status: 200, redirected: true},
    {status: 403, redirected: false},
    {status: 429, redirected: false},
    {status: 503, redirected: false},
  ]) {
    await assert.rejects(ensureEditedUpload({url, put, fetchImpl:async()=>response}), /Storage state unavailable/);
  }
  await assert.rejects(ensureEditedUpload({url, put, fetchImpl:async()=>{throw Error("offline");}}), /offline/);
  assert.equal(puts, 0);
  await ensureEditedUpload({url, put, fetchImpl:async()=>new Response(null,{status:404})});
  assert.equal(puts, 1);
  await ensureEditedUpload({url, put, fetchImpl:async()=>new Response(null,{status:200})});
  assert.equal(puts, 1);
});

test("caption drafting either emits readable serialized cues or fails closed",()=>{
  const longWord = "x".repeat(30);
  const result = subtitles(captionDraft([{text:longWord,timestamp:[0,0.2]}],4),4);
  assert.equal(result[0].text,longWord);
  assert.ok(result[0].end >= longWord.length / 23);
  for(const [words,duration] of [
    [[{text:"Hello",timestamp:[0,0.1]},{text:"x".repeat(50),timestamp:[0.2,0.3]}],4],
    [[{text:"Late",timestamp:[3.8,3.9]}],4],
    [[{text:"x".repeat(60),timestamp:[0,0.8]}],1],
    [[{text:"amazon.com",timestamp:[0,2]}],4],
  ]) assert.throws(()=>captionDraft(words,duration),/readable aligned captions/);
});

test("index-only SRT blocks report a caption error, not an internal exception", () => {
  for (const bad of ["1", "1\n\n2", "1\n00:00:00,000 --> 00:00:01,000\nHello\n\n2"]) {
    assert.throws(() => subtitles(bad, 4), {name:"Error", message:"Paste timed SRT captions or choose a silent edit."});
  }
  assert.deepEqual(subtitles("1\n00:00:00,000 --> 00:00:01,000\nHello", 4), [{start:0,end:1,text:"Hello"}]);
});

for (const [name, first, second] of [
  ["retries a transient read error and reports an unsupported codec", 2, 4],
  ["recovers once from a metadata deadline and returns measured metadata", "deadline", "ready"],
  ["reports a persistent deadline after one recovery", "deadline", "deadline"],
  ["rejects a damaged stream without retrying", 3, null],
]) {
  test(`metadata ${name}`, async (t) => {
    const { readVideoMetadata } = await import("../app/media-upload/metadata.js");
    const outcomes = [first, second];
    const videos = [];
    const revoked = [];
    const header = Buffer.from("000000106674797069736f6d00000000000000096d6f6f7600000000096d64617400", "hex");
    const extraBoxes = second === "ready" ? Array(4100).fill(Buffer.from("0000000866726565", "hex")) : [];
    const fixture = Buffer.concat([header, ...extraBoxes]);
    const oldDocument = globalThis.document;
    globalThis.document = {
      body: { append(video) { video.mounted = true; } },
      createElement() {
        const video = {
          readyState: 0, error: null, style: {},
          setAttribute() {},
          remove() { this.mounted = false; },
          removeAttribute() { this.src = ""; },
          addEventListener(event, listener) { this["on" + event] = listener; },
          removeEventListener(event) { this["on" + event] = null; },
          load() {
            if (!this.src || !this.mounted) return;
            const outcome = outcomes.shift();
            queueMicrotask(() => {
              if (outcome === "deadline") deadline();
              else if (outcome === "ready") {
                Object.assign(this, { readyState: 1, duration: 4, videoWidth: 360, videoHeight: 640 });
                this.onloadedmetadata?.();
                queueMicrotask(() => {
                  this.waitedForFrame = typeof this.onloadeddata === "function";
                  this.readyState = 2;
                  this.onloadeddata?.();
                });
              } else {
                this.error = { code: outcome };
                this.onerror?.();
              }
            });
          },
        };
        videos.push(video);
        return video;
      },
    };
    t.after(() => { globalThis.document = oldDocument; });
    let deadline;
    t.mock.method(globalThis, "setTimeout", callback => { deadline = callback; });
    const revoke = URL.revokeObjectURL.bind(URL);
    t.mock.method(URL, "revokeObjectURL", url => { revoked.push(url); revoke(url); });
    const reading = readVideoMetadata(new Blob([fixture]), { frame: true });
    if (second === "ready") {
      assert.deepEqual(await reading, { durationSeconds: 4, width: 360, height: 640 });
      assert.equal(videos.at(-1).waitedForFrame, true);
      assert.equal(videos.at(-1).onloadeddata, null);
    }
    else await assert.rejects(reading, second === 4 ? /unsupported/ : second === "deadline" ? /timed out/ : /could not decode/);
    assert.equal(videos.length, second === null ? 1 : 2);
    assert.equal(new Set(revoked).size, videos.length);
    assert.ok(videos.every(video => !video.mounted && video.onerror === null && video.onloadedmetadata === null));
  });
}
