import test from "node:test";
import assert from "node:assert/strict";
import { figureHasUnreviewedIdentity } from "../lib/epn-figure-guard.mjs";

test("explicitly unreviewed figure is blocked", () => assert.equal(figureHasUnreviewedIdentity({ name: "Known", needsReview: true }), true));
test("real EPN placeholder names are blocked regardless of review flag", () => {
  for (const name of ["ADD_REMAINING_FIGURES", "ADD_FIGURES_FROM_OFFICIAL_LINEUP", "REPLACE_FIGURE", "placeholder"]) {
    assert.equal(figureHasUnreviewedIdentity({ name, needsReview: false }), true, name);
  }
});
test("legitimate known identity preserved", () => assert.equal(figureHasUnreviewedIdentity({ name: "Blow Dry", needsReview: false }), false));
test("historical no-review-marker fixtures preserved for compatibility", () => assert.equal(figureHasUnreviewedIdentity({ name: "Michael Jordan #1" }), false));
test("malformed missing identity blocked", () => assert.equal(figureHasUnreviewedIdentity({ name: null }), true));
