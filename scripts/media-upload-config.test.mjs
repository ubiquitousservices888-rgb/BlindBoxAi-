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

import { verifyHostedEdit, digest } from "../lib/mobile-cut.mjs";
test("stored edited bytes must match before staging, even on retry",async()=>{
  const bytes=new TextEncoder().encode("clip");
  const hash=await digest(bytes);
  const reply=value=>new Response(value,{headers:{"Content-Type":"video/mp4","Content-Length":"4"}});
  await verifyHostedEdit(reply(bytes),hash,4);
  for (const value of ["Clip","cl","extra"])
    await assert.rejects(verifyHostedEdit(reply(value),hash,4));
  await assert.rejects(verifyHostedEdit(new Response(bytes),hash,4));
});
