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
test("missing or non-boolean review state fails closed for direct affiliate links", () => {
  for (const needsReview of [undefined, null, "false", 0, true]) {
    assert.equal(figureHasUnreviewedIdentity({ name: "Michael Jordan #1", needsReview }), true);
  }
});
test("only an explicit false review marker can proceed", () =>
  assert.equal(figureHasUnreviewedIdentity({ name: "Michael Jordan #1", needsReview: false }), false));
test("malformed missing identity blocked", () => assert.equal(figureHasUnreviewedIdentity({ name: null }), true));
test("blank reviewed identities fail closed", () => {
  for (const name of ["", " ", "\t\n", "\u00a0"]) {
    assert.equal(figureHasUnreviewedIdentity({ name, needsReview: false }), true);
  }
});

import { resolveReadonlyEbayOutboundTarget } from "../lib/ebay-outbound-readonly.mjs";

test("actual outbound resolver denies placeholder and flagged figures without reaching eBay", () => {
  const previous = process.env.NEXT_PUBLIC_EPN_CAMPID;
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339171775";
  try {
    const series = { slug: "fixture-collection", brand: "Fixture", name: "Collection", figures: [
      { name: "ADD_REMAINING_FIGURES", needsReview: true },
      { name: "Flagged Genuine", needsReview: true },
      { name: "Unmarked Genuine" },
      { name: "Reviewed Genuine", needsReview: false },
      { name: "Add_On", needsReview: false },
      { name: "YOUR_FIGURE", needsReview: false },
    ] };
    const resolve = (figure) => resolveReadonlyEbayOutboundTarget({
      requestUrl: "https://blindboxai.com/api/out/ebay?series=fixture-collection&figure=" + encodeURIComponent(figure) + "&kind=active&placement=series_table",
      getSeriesFn: (slug) => slug === series.slug ? series : null,
    });
    for (const name of ["ADD_REMAINING_FIGURES", "Flagged Genuine", "Unmarked Genuine", "YOUR_FIGURE"]) {
      const blocked = resolve(name);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.target, null);
      assert.equal(blocked.reason, "figure-needs-review");
    }
    for (const name of ["Reviewed Genuine", "Add_On"]) {
      const valid = resolve(name);
      assert.equal(valid.status, 302);
      assert.equal(new URL(valid.target).searchParams.get("campid"), "5339171775");
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = previous;
  }
});

test("mixed-case reviewed names remain valid while placeholder text stays blocked", () => {
  for (const name of ["Add_On", "Your_Pick", "Replace_Item", "Insert_Card", "exampleXcom"]) {
    assert.equal(figureHasUnreviewedIdentity({ name, needsReview: false }), false, name);
    assert.equal(figureHasUnreviewedIdentity({ name, needsReview: true }), true, name);
  }
  for (const name of ["ADD_FIGURE", "INSERT_FIGURE", "REPLACE_FIGURE", "YOUR_FIGURE", "PLACEHOLDER", "EXAMPLE.COM"]) {
    assert.equal(figureHasUnreviewedIdentity({ name, needsReview: false }), true, name);
  }
});
