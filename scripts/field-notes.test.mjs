import test from "node:test";
import assert from "node:assert/strict";
import { renderNotes, scenes } from "../lib/field-notes.mjs";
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
