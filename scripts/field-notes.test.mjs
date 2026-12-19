import test from "node:test";
import assert from "node:assert/strict";
import { panel, renderNotes, scenes } from "../lib/field-notes.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("collector notes distinguish the two guide numbers without prices", () => {
  assert.deepEqual(scenes[0].slice(2,4), ["152/128", "158/128"]);
  assert.ok(scenes.every(scene => scene.length === 5 && !scene.join("").includes("$")));
});

test("local renderer requires a model and never replaces a review asset", async t => {
  const dir = mkdtempSync(join(tmpdir(), "notes-test-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const dest = join(dir, "review.mp4");
  await assert.rejects(renderNotes(dir,dest), /Local q8 model/);
  mkdirSync(join(dir,"onnx"));
  writeFileSync(join(dir,"onnx/model_quantized.onnx"), "");
  await assert.rejects(renderNotes(dir,dest), /Incomplete local Kokoro/);
  writeFileSync(dest, "prior");
  await assert.rejects(renderNotes(dir,dest), /new .mp4/);
  assert.equal(readFileSync(dest,"utf8"), "prior");
});

test("every review scene includes readable captions, illustration label and affiliate disclosure", () => {
  for (const [index,scene] of scenes.entries()) {
    const text = panel(scene,index).toString().replace(/<[^>]+>/g," ").replace(/\s+/g," ");
    assert.ok(text.includes("ILLUSTRATIVE EXAMPLES"));
    assert.ok(text.includes("#ad BlindBoxAI may earn a commission from qualifying purchases."));
    const expected = [
      "Two Mew ex listings look alike. Which one matches your card?",
      "Look near the bottom edge. 152/128 is different from 158/128.",
    ][index] ?? scene[4];
    assert.ok(text.includes(expected));
  }
  for (const invalid of ["", "word ".repeat(80), "x".repeat(35)]) {
    assert.throws(() => panel([...scenes[0].slice(0,4),invalid],0), /Caption exceeds/);
  }
});

import { stageFieldNotes, verifyTicket, verifyStoredCut, verifyStagedCut } from "../lib/field-notes-staging.mjs";
import { REVIEW_OBJECT_PREFIX } from "../lib/hair-salon-asset.mjs";

const path = "media/review/sha256-b0e32a165e3198c31c80313478a8da28ea81ba86fbf3f850fabc3a93e2fd7b5f.mp4";

test("queue readback must preserve exact media, run, campaign and unapproved state", () => {
  const result = {state:"READY_FOR_REVIEW",approved:false,videoUrl:REVIEW_OBJECT_PREFIX+path,
    title:"Pokémon Mew ex collector check | 152/128 vs 158/128",
    researchRunId:"rv-5e5f97f4abc5a426",campaignId:"bb-rv-5e5f97f4abc5a426"};
  assert.deepEqual(verifyStagedCut(result),{run:result.researchRunId,approved:false});
  for (const key of Object.keys(result)) {
    assert.throws(()=>verifyStagedCut({...result,[key]:key==="approved" ? true : "changed"}),/identity unconfirmed/);
  }
});

test("stored media with altered bytes is rejected even with expected response metadata", async () => {
  const headers = {"content-type":"video/mp4","content-length":"1485600"};
  await assert.rejects(verifyStoredCut(new Response(Buffer.alloc(1485600),{headers})), /media changed/);
  await assert.rejects(verifyStoredCut(new Response(Buffer.alloc(1485601),{headers})), /Oversized/);
});

test("wrong cut or missing upload credential never contacts storage", async () => {
  let calls = 0;
  const transport = () => {calls++;};
  await assert.rejects(stageFieldNotes(Buffer.alloc(1485600),"test",transport),/cut mismatch/);
  await assert.rejects(stageFieldNotes(Buffer.alloc(0),"",transport),/authorization/);
  assert.equal(calls,0);
});

test("signed ticket must bind the exact storage origin, bucket and immutable path", () => {
  const publicUrl = REVIEW_OBJECT_PREFIX + path;
  const signedUrl = publicUrl.replace("/object/public/","/object/upload/sign/")+"?token=fixture";
  assert.equal(verifyTicket({path,publicUrl,signedUrl}).href,signedUrl);
  for (const bad of [signedUrl.replace(".supabase.co",".invalid"), signedUrl+"&token=second",
      signedUrl.replace(path,"other.mp4"), publicUrl, signedUrl+"#fragment"]) {
    assert.throws(()=>verifyTicket({path,publicUrl,signedUrl:bad}));
  }
});

import { frame, score, seconds, renderShipping } from "../lib/field-notes-shipping.mjs";

test("shipping cut keeps the disclosure, price comparison and final fee check in frame", async () => {
  for (const n of [0,107,108,252,390,460,647]) {
    const svg=frame(n).toString();
    assert.match(svg,/1080" height="1920/);
    assert.match(svg,/#ad BlindBoxAI may earn a commission/);
    assert.match(svg,/from qualifying purchases/);
    assert.doesNotMatch(svg,/NaN|Infinity|<image|<script/);
  }
  assert.match(frame(252).toString(),/\$18 \+ \$5.*\$23/s);
  assert.match(frame(647).toString(),/Include taxes and fees/);
  await assert.rejects(renderShipping("wrong.wav"),/new .mp4/);
});

test("original instrumental score matches video length and has headroom",()=>{
  const pcm=score();
  assert.equal(pcm.length,Math.round(seconds*48000)*4);
  let peak=0;
  for (let i=0;i<pcm.length;i+=4) peak=Math.max(peak,Math.abs(pcm.readFloatLE(i)));
  assert.ok(peak>.1 && peak<1);
});
