import assert from "node:assert/strict";
import test from "node:test";

import landingDocument from "../data/review-video-landings.json" with { type: "json" };
import { getSeries, ebayOutboundPath, epnCustomId } from "../lib/data.js";
import { resolveReadonlyEbayOutboundTarget } from "../lib/ebay-outbound-readonly.mjs";
import { reviewVideoLanding, qualifyingLanding } from "../lib/review-landing.mjs";
import { buildTrackedSocialCta } from "../lib/social-attribution.mjs";
import { evaluateAffiliateEligibility } from "../lib/market-eligibility.mjs";

const SAMPLE_RUN_ID = "rv-0123456789abcdef"; // synthetic test ID, NEVER an actual approved queue row
const MACARON_SLUG = "labubu-the-monsters-exciting-macaron";
const MACARON_LANDING = `/series/${MACARON_SLUG}`;
const MACARON_FIGURE = "Sesame Bean";

test("supported POP MART route exists but has no inferred owner video binding", () => {
  const candidate = qualifyingLanding(MACARON_LANDING);
  assert.equal(candidate?.topic, "pop_mart");
  const series = getSeries(MACARON_SLUG);
  assert.equal(series?.slug, MACARON_SLUG);
  assert.ok(series.figures.some((item) => item.name === MACARON_FIGURE && item.needsReview === false));
  // Identity review is not market evidence and cannot authorize a purchase CTA.
  assert.equal(evaluateAffiliateEligibility(series).verifiedMarketRecordCount, 0);
  assert.equal(evaluateAffiliateEligibility(series).eligible, false);
  // A local uploaded video has no approved Supabase run ID or canonical media binding.
  assert.equal(Object.hasOwn(landingDocument.landings, SAMPLE_RUN_ID), false);
  assert.equal(reviewVideoLanding({
    research_run_id: SAMPLE_RUN_ID,
    video_url: "https://not-a-canonical-review-object.invalid/example.mp4",
    vertical: "pop_mart",
    title: "Unpacking the Labubu Macaron Obsession",
  }).qualifies, false);
});

test("sample supported series retains campaign and source in first-party outbound and EPN URL", () => {
  const previousCampaign = process.env.NEXT_PUBLIC_EPN_CAMPID;
  // Deterministic LOCAL TEST fixture; no provider account call, publisher or outbound click.
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339000000";
  try {
    for (const platform of ["youtube", "tiktok"]) {
      const landing = new URL(buildTrackedSocialCta(`https://www.blindboxai.com${MACARON_LANDING}`, {
        runId: SAMPLE_RUN_ID,
        service: platform,
      }));
      const campaign = `bb-${SAMPLE_RUN_ID}`;
      assert.equal(landing.pathname, MACARON_LANDING);
      assert.equal(landing.searchParams.get("campaign"), campaign);
      assert.equal(landing.searchParams.get("source"), platform);

      const outbound = new URL(ebayOutboundPath(MACARON_SLUG, MACARON_FIGURE, "active", {
        campaignId: landing.searchParams.get("campaign"),
        source: landing.searchParams.get("source"),
      }), "https://www.blindboxai.com");

      assert.equal(outbound.pathname, "/api/out/ebay");
      assert.equal(outbound.searchParams.get("series"), MACARON_SLUG);
      assert.equal(outbound.searchParams.get("figure"), MACARON_FIGURE);
      assert.equal(outbound.searchParams.get("kind"), "active");
      assert.equal(outbound.searchParams.get("placement"), "series_table");
      assert.equal(outbound.searchParams.get("campaign"), campaign);
      assert.equal(outbound.searchParams.get("source"), platform);

      // A reviewed identity can produce an offline structural search URL.
      // The series page still requires separate market evidence for purchase CTAs.
      const approved = resolveReadonlyEbayOutboundTarget({
        requestUrl: outbound.toString(), referer: landing.toString(),
      });
      const unreviewedSeries = { slug: MACARON_SLUG, name: "Fixture Collection", brand: "Fixture",
        figures: [{ name: MACARON_FIGURE, needsReview: true }] };
      const denied = resolveReadonlyEbayOutboundTarget({
        requestUrl: outbound.toString(), referer: landing.toString(),
        getSeriesFn: slug => slug === MACARON_SLUG ? unreviewedSeries : null,
      });
      assert.equal(denied.status, 409);
      assert.equal(denied.reason, "figure-needs-review");
      assert.equal(denied.target, null);
      assert.equal(approved.status, 302);
      const target = new URL(approved.target);
      const expectedCustomId = epnCustomId({
        seriesSlug: MACARON_SLUG, figure: MACARON_FIGURE,
        kind: "active", placement: "series_table", campaignId: campaign, source: platform,
      });
      assert.equal(target.searchParams.get("campid"), "5339000000");
      assert.equal(target.searchParams.get("customid"), expectedCustomId);
      assert.equal(approved.customId, expectedCustomId);
      assert.equal(approved.campaignId, campaign);
      assert.equal(approved.outboundSource, platform);
      assert.equal(approved.figure.name, MACARON_FIGURE);
      assert.equal(target.searchParams.get("LH_Sold"), null);
      assert.equal(target.searchParams.get("LH_Complete"), null);

      const sold = new URL(outbound);
      sold.searchParams.set("kind", "sold");
      const soldResult = resolveReadonlyEbayOutboundTarget({
        requestUrl: sold.toString(), referer: landing.toString(),
      });
      assert.equal(soldResult.status, 302);
      const soldTarget = new URL(soldResult.target);
      assert.equal(soldTarget.searchParams.get("LH_Sold"), "1");
      assert.equal(soldTarget.searchParams.get("LH_Complete"), "1");
      assert.equal(soldTarget.searchParams.get("customid"), epnCustomId({
        seriesSlug: MACARON_SLUG, figure: MACARON_FIGURE,
        kind: "sold", placement: "series_table", campaignId: campaign, source: platform,
      }));
      assert.notEqual(soldResult.customId, approved.customId);
      assert.equal(soldResult.campaignId, campaign);
      assert.equal(soldResult.outboundSource, platform);
    }
  } finally {
    if (previousCampaign === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = previousCampaign;
  }
});

test("an unmapped ID, altered media and off-topic vertical cannot borrow a mapped affiliate CTA", () => {
  for (const [runId, choice] of Object.entries(landingDocument.landings)) {
    assert.match(runId, /^rv-[a-f0-9]{16}$/);
    const reviewed = {
      research_run_id: runId, video_url: choice.video_url, vertical: choice.vertical,
    };
    assert.equal(reviewVideoLanding(reviewed).qualifies, true, runId);
    assert.equal(reviewVideoLanding({ ...reviewed, video_url: choice.video_url.replace(".mp4", "-altered.mp4") }).qualifies, false);
    assert.equal(reviewVideoLanding({ ...reviewed, vertical: "sports_cards" }).qualifies, false);
    assert.equal(reviewVideoLanding({ ...reviewed, research_run_id: SAMPLE_RUN_ID }).qualifies, false);
  }
  assert.equal(qualifyingLanding("/shop/accessories"), null, "Amazon accessories are not a verified EPN landing");
  assert.equal(qualifyingLanding("/guides/card-protection-before-grading"), null);
  assert.equal(qualifyingLanding("/guides/base-set-charizard"), null);
});
