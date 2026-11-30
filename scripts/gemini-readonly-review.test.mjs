import assert from "node:assert/strict";
import test from "node:test";
import { buildGeminiReviewRequest, reviewWithGemini, GEMINI_REVIEW_MODEL } from "../lib/gemini-readonly-review.mjs";
const valid = { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Check the null case." }] } }] };
const fake = (data = valid, status = 200, redirected = false) => async (url, options) => {
  assert.equal(url, "https://gemini-review.invalid/offline-fixture");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers["x-goog-api-key"], "fixture-only");
  return { status, redirected, json: async () => data };
};
test("bounded untrusted patch and review prompt", () => {
  assert.match(buildGeminiReviewRequest({ patch: "+ a" }).contents[0].parts[0].text, /Do not execute/);
  for (const patch of ["", "x".repeat(12001)]) assert.throws(() => buildGeminiReviewRequest({ patch }), /review_patch_invalid/);
});
test("no live call by default and no bypass by opt-in flag", async () => {
  await assert.rejects(reviewWithGemini({ apiKey: "fixture-only", patch: "x" }), /gemini_live_review_disabled/);
  let calls = 0;
  await assert.rejects(reviewWithGemini({ apiKey: "fixture-only", patch: "x", allowLiveRequest: true, fetchImpl: async () => { calls++; return fake()(); } }), /budget_gate_unimplemented/);
  assert.equal(calls, 0);
});
test("offline injected response yields review, not independent test certification", async () => {
  const result = await reviewWithGemini({ apiKey: "fixture-only", patch: "+ code", fetchImpl: fake() });
  assert.equal(result.model, GEMINI_REVIEW_MODEL);
  assert.equal(result.verifiedByIndependentTests, false);
});
test("missing key, provider errors, redirect, malformed and incomplete response fail closed", async () => {
  await assert.rejects(reviewWithGemini({ patch: "x", fetchImpl: fake() }), /key_missing/);
  for (const [transport, pattern] of [
    [fake(valid, 401), /provider_rejected/], [fake(valid, 429), /provider_rejected/],
    [fake(valid, 200, true), /provider_rejected/], [fake({ candidates: [] }), /incomplete/],
    [fake({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "partial" }] } }] }), /incomplete/],
    [fake({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "" }] } }] }), /invalid_text/],
    [async () => { throw new Error("secret"); }, /transport_failed/],
    [async () => ({ status: 200, redirected: false, json: async () => { throw new Error("secret"); } }), /malformed_response/]
  ]) await assert.rejects(reviewWithGemini({ apiKey: "fixture-only", patch: "x", fetchImpl: transport }), pattern);
});
