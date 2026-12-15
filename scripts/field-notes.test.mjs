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
