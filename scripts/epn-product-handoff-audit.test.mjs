import { resolveReadonlyEbayOutboundTarget } from "../lib/ebay-outbound-readonly.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { inspectProductHandoff, inspectCatalog } from "./epn-product-handoff-audit.mjs";

const fixture = { slug:"labubu-fixture", name:"Collection", brand:"POP MART", figures:[
  {name:"Figure Alpha", needsReview:false},
  {name:"ADD_REMAINING_FIGURES", needsReview:true},
] };

test("exact product search preserves figure identity and EPN attribution in both views", () => {
  const original = process.env.NEXT_PUBLIC_EPN_CAMPID;
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339000000";
  try {
    for (const kind of ["active","sold"]) {
      const output=inspectProductHandoff({series:fixture,figure:fixture.figures[0],kind});
      assert.equal(output.ok,true,JSON.stringify(output));
      assert.equal(output.classification,"verified-offline-search-link");
    }
  } finally {
    if (original === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID=original;
  }
});
test("placeholder products do not produce merchant redirects", () => {
  const original = process.env.NEXT_PUBLIC_EPN_CAMPID;
  process.env.NEXT_PUBLIC_EPN_CAMPID="5339000000";
  try {
    const output=inspectProductHandoff({series:fixture,figure:fixture.figures[1]});
    assert.equal(output.ok,true,JSON.stringify(output));
    assert.equal(output.status,409);
  } finally {
    if(original===undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID; else process.env.NEXT_PUBLIC_EPN_CAMPID=original;
  }
});
test("bad figure destinations fail closed and catalog audit covers active plus sold", () => {
  const output=inspectProductHandoff({series:fixture,figure:fixture.figures[0],resolver:()=>({status:503,target:null,reason:"epn-tracking-unavailable"})});
  assert.equal(output.ok,false);
  const old=process.env.NEXT_PUBLIC_EPN_CAMPID;
  process.env.NEXT_PUBLIC_EPN_CAMPID="5339000000";
  try {
    const report=inspectCatalog([fixture]);
    assert.equal(report.tested,4);
    assert.equal(report.failed,0,JSON.stringify(report.results));
    assert.equal(report.verified,2);
    assert.equal(report.reviewRequired,2);
    const tagged=inspectCatalog([fixture], { attribution:{campaignId:"qa-fixture",source:"youtube"} });
    assert.equal(tagged.tested,4);
    assert.equal(tagged.verified,2);
    assert.equal(tagged.reviewRequired,2);
    assert.equal(tagged.failed,0,JSON.stringify(tagged.results));
    const inspect = (override) => inspectProductHandoff({
      series: fixture, figure: fixture.figures[0],
      attribution: { campaignId: "qa-fixture", source: "youtube" },
      resolver: request => {
        const result = resolveReadonlyEbayOutboundTarget(request);
        assert.equal(new URL(result.target).searchParams.get("customid"), result.customId);
        return { ...result, ...override };
      },
    }).ok;
    assert.equal(inspect({}), true);
    for (const field of ["customId", "campaignId", "outboundSource"]) {
      assert.equal(inspect({ [field]: "wrong" }), false, field);
    }
  } finally {if(old===undefined)delete process.env.NEXT_PUBLIC_EPN_CAMPID;else process.env.NEXT_PUBLIC_EPN_CAMPID=old;}
});

import { buildEbaySearchUrl } from "../lib/affiliate-policy.mjs";

test("audit rejects incomplete tracking, incorrect history filters and unrelated review denials", () => {
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  const campid = "5339000000";
  const customId = "bb.none.figure-alpha";
  process.env.NEXT_PUBLIC_EPN_CAMPID = campid;
  try {
    const check = (kind, mutate, id = customId) => {
      const target = new URL(buildEbaySearchUrl({ query: "POP MART Collection Figure Alpha", kind, campid, customId: id }));
      mutate?.(target);
      return inspectProductHandoff({ series: fixture, figure: fixture.figures[0], kind,
        resolver: () => ({ status: 302, target: target.href, customId: id }) }).ok;
    };
    assert.equal(check("active"), true);
    assert.equal(check("sold"), true);
    assert.equal(check("active", target => target.searchParams.set("_nkw", "Wrong Item")), false);
    assert.equal(check("active", null, "bb.none.figure-beta"), false);
    for (const key of ["mkcid", "mkrid", "siteid", "campid", "toolid", "mkevt", "customid"]) {
      assert.equal(check("active", url => url.searchParams.delete(key)), false, key);
    }
    for (const key of ["LH_Sold", "LH_Complete"]) {
      assert.equal(check("active", url => url.searchParams.set(key, "0")), false, key);
      assert.equal(check("sold", url => url.searchParams.delete(key)), false, key);
    }
    for (const reason of ["figure-needs-review", "unrelated-error"]) {
      assert.equal(inspectProductHandoff({ series: fixture, figure: fixture.figures[1],
        resolver: () => ({ status: 409, target: null, reason }) }).ok, reason === "figure-needs-review");
    }
  } finally {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = prior;
  }
});

import { readFileSync } from "node:fs";
import { getSeries, ebayOutboundPath } from "../lib/data.js";
import { evaluateAffiliateEligibility } from "../lib/market-eligibility.mjs";

test("Exciting Macaron uses the exact manufacturer lineup, with no invented market evidence", () => {
  const slug = "labubu-the-monsters-exciting-macaron";
  const expected = ["Sesame Bean", "Sea Salt Coconut", "Green Grape", "Lychee Berry", "Soymilk", "Toffee", "Chestnut Cocoa"];
  const retired = ["Blueberry Macaron", "Strawberry Macaron", "Matcha Macaron", "Lemon Macaron", "Raspberry Macaron", "Caramel Macaron", "Lavender Macaron", "Secret Macaron"];
  const series = getSeries(slug);
  assert.deepEqual(series.figures.map(f => f.name), expected);
  assert.deepEqual(series.figures.filter(f => f.rarity === "secret").map(f => f.name), ["Chestnut Cocoa"]);
  assert.equal(series._dataQuality.figureIdentities.status, "verified");
  assert.equal(series._dataQuality.figureIdentities.source, "https://www.popmart.com/us/products/1789");
  assert.match(series._dataQuality.figureIdentities.checked_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(series._dataQuality.retailUSD.status, "unverified");
  assert.equal(series._dataQuality.pullOdds.status, "unverified");
  assert.equal(series.marketPricing.sampleSize, 0);
  assert.deepEqual(series.marketPricing.variants, []);
  for (const f of series.figures) {
    assert.equal(f.needsReview, false);
    assert.equal(f.resaleLow, null);
    assert.equal(f.resaleHigh, null);
    assert.doesNotMatch(f.evidence, /\d{4}-\d{2}-\d{2}/);
  }
  const priceData = JSON.parse(readFileSync(new URL("../data/labubu-market-pricing.json", import.meta.url), "utf8"));
  const prices = priceData.series.find(s => s.slug === slug).variants;
  assert.deepEqual(prices.map(f => f.variant), expected);
  assert.deepEqual(prices.map(f => f.rarity), series.figures.map(f => f.rarity));
  for (const f of prices) {
    assert.equal(f.price_low, null);
    assert.equal(f.price_median, null);
    assert.equal(f.price_high, null);
    assert.equal(f.sample_size, 0);
    assert.equal(f.checked_at, null);
    assert.equal(f.source, null);
    assert.equal(f.status, "STALE_SEED_DATA");
  }
  assert.equal(evaluateAffiliateEligibility(series).eligible, false);
  assert.equal(evaluateAffiliateEligibility(series).verifiedMarketRecordCount, 0);

  const previous = process.env.NEXT_PUBLIC_EPN_CAMPID;
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339000000"; // Synthetic, zero provider requests.
  try {
    const attribution = { campaignId: "qa-macaron", source: "youtube" };
    const report = inspectCatalog([series], { attribution });
    assert.equal(report.tested, 14);
    assert.equal(report.failed, 0);
    assert.equal(report.verified, 14);
    const ids = new Set();
    for (const figure of series.figures) {
      for (const kind of ["active", "sold"]) {
        const result = resolveReadonlyEbayOutboundTarget({
          requestUrl: new URL(ebayOutboundPath(slug, figure.name, kind, attribution), "https://blindboxai.com").href,
        });
        assert.equal(result.status, 302);
        assert.equal(result.figure.name, figure.name);
        const target = new URL(result.target);
        assert.equal(target.searchParams.get("_nkw"), `${series.brand} ${series.name} ${figure.name}`);
        assert.equal(target.searchParams.get("customid"), result.customId);
        assert.equal(ids.has(result.customId), false);
        ids.add(result.customId);
      }
    }
    assert.equal(ids.size, 14);
    for (const name of retired) for (const kind of ["active", "sold"]) {
      const result = resolveReadonlyEbayOutboundTarget({
        requestUrl: new URL(ebayOutboundPath(slug, name, kind, attribution), "https://blindboxai.com").href,
      });
      assert.equal(result.status, 404);
      assert.equal(result.target, null);
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = previous;
  }
});
