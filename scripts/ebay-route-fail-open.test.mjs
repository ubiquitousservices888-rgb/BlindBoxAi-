import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const CAMPID = "5339171775";

function assertTrackedEbayRedirect(response) {
  assert.equal(response.status, 302);
  const location = response.headers.get("location");
  assert.ok(location);
  const url = new URL(location);
  assert.equal(url.protocol, "https:");
  assert.match(url.hostname, /(^|\.)ebay\.com$/i);
  assert.equal(url.searchParams.get("campid"), CAMPID);
}

test("classifier failure preserves approved redirects and denies unreviewed series identities", async (t) => {
  const prior = {
    nextPublic: process.env.NEXT_PUBLIC_EPN_CAMPID,
    epnCampaign: process.env.EBAY_EPN_CAMPAIGN_ID,
    genaiApproval: process.env.EPN_GENAI_PROMOTIONAL_METHOD_APPROVED,
  };
  process.env.NEXT_PUBLIC_EPN_CAMPID = CAMPID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPID;
  process.env.EPN_GENAI_PROMOTIONAL_METHOD_APPROVED = "true";

  t.after(() => {
    if (prior.nextPublic === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = prior.nextPublic;
    if (prior.epnCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prior.epnCampaign;
    if (prior.genaiApproval === undefined) delete process.env.EPN_GENAI_PROMOTIONAL_METHOD_APPROVED;
    else process.env.EPN_GENAI_PROMOTIONAL_METHOD_APPROVED = prior.genaiApproval;
  });

  const nextServerStub = new URL("./fixtures/next-server-test-stub.mjs", import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "next/server") {
        return { url: nextServerStub.href, shortCircuit: true };
      }
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier)) {
        for (const suffix of [".js", ".mjs"]) {
          try {
            return nextResolve(`${specifier}${suffix}`, context);
          } catch {}
        }
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());

  let classifierMode = "throw";
  t.mock.module(new URL("../lib/click-quality.mjs", import.meta.url), {
    exports: {
      classifyAffiliateRequest() {
        if (classifierMode === "throw") throw new Error("forced classifier failure");
        return { clientClass: classifierMode, qualityReason: "fixture_only" };
      },
    },
  });

  let recordedClicks = 0;
  t.mock.module(new URL("../lib/supabase-telemetry.mjs", import.meta.url), {
    exports: {
      recordAffiliateClick() {
        recordedClicks += 1;
        return Promise.resolve({ ok: true });
      },
    },
  });

  let browseCalls = 0;
  t.mock.module(new URL("../lib/ebay-production-api.mjs", import.meta.url), {
    exports: {
      normalizeEbayAffiliateReference(value) {
        return String(value || "")
          .trim()
          .replace(/[^A-Za-z0-9._-]/g, "-")
          .replace(/-+/g, "-")
          .slice(0, 256);
      },
      async getEbayProductionItem({ itemId, affiliateReferenceId }) {
        browseCalls += 1;
        const target = new URL("https://www.ebay.com/itm/800688881524");
        target.searchParams.set("mkcid", "1");
        target.searchParams.set("campid", CAMPID);
        target.searchParams.set("customid", String(affiliateReferenceId || ""));
        return {
          itemId: String(itemId || "v1|800688881524|0"),
          title: "Verified test listing",
          affiliateUrl: target.toString(),
        };
      },
    },
  });

  const [{ GET: seriesGet, HEAD: seriesHead }, { GET: liveGet }, { GET: offerGet }, { GET: ownerCardGet }] =
    await Promise.all([
      import("../app/api/out/ebay/route.js?fail-open-route-test"),
      import("../app/api/out/ebay-live/route.js?fail-open-route-test"),
      import("../app/api/out/offer/route.js?fail-open-route-test"),
      import("../app/api/out/owner-card/route.js?fail-open-route-test"),
    ]);

  const cases = [
    {
      name: "series route",
      handler: seriesGet,
      request: new Request(
        "https://blindboxai.com/api/out/ebay?series=labubu-the-monsters-hair-salon&figure=Blow%20Dry&kind=active&placement=series_table&itemSlug=Blow%20Dry",
        { headers: { "user-agent": "Mozilla/5.0" } },
      ),
    },
    {
      name: "buy-or-pass offer route",
      handler: offerGet,
      request: new Request(
        "https://blindboxai.com/api/out/offer?offer=twinkle-twinkle-savor-the-moment--strong-bread&kind=active",
        { headers: { "user-agent": "Mozilla/5.0" } },
      ),
    },
    {
      name: "live item route",
      handler: liveGet,
      request: new Request(
        "https://blindboxai.com/api/out/ebay-live?item=v1%7C800688881524%7C0&context=offer&id=twinkle-twinkle-savor-the-moment--strong-bread",
        { headers: { "user-agent": "Mozilla/5.0" } },
      ),
    },
    {
      name: "owner-card route",
      handler: ownerCardGet,
      request: new Request(
        "https://blindboxai.com/api/out/owner-card?id=2021-bowman-platinum-nick-gonzales-pe-23-auto",
        { headers: { "user-agent": "Mozilla/5.0" } },
      ),
    },
  ];

  for (const routeCase of cases) {
    const response = await routeCase.handler(routeCase.request);
    if (routeCase.name === "series route") {
      // Source fixture is explicitly needsReview=true; buyer redirect must fail closed.
      assert.equal(response.status, 409);
      assert.equal(response.headers.get("location"), null);
    } else {
      assertTrackedEbayRedirect(response);
    }
  }
  assert.equal(recordedClicks, 3, "only approved-path redirects schedule mocked telemetry");
  assert.equal(browseCalls, 2, "two legitimate live-item lookups occurred");

  // HEAD is an actual first-party route invocation, not a source-text match.
  // The mocked telemetry and provider counters must remain unchanged.
  const { allSeries, ebayOutboundPath } = await import("../lib/data.js");
  const { figureHasUnreviewedIdentity } = await import("../lib/epn-figure-guard.mjs");
  const eligibleSeries = allSeries().find(s => s.figures.some(f => !figureHasUnreviewedIdentity(f)));
  assert.ok(eligibleSeries, "catalog must contain a reviewed identity for the positive HEAD case");
  const reviewedFigure = eligibleSeries.figures.find(f => !figureHasUnreviewedIdentity(f));
  const headUrl = new URL(ebayOutboundPath(eligibleSeries.slug, reviewedFigure.name, "active", { campaignId: "qa-head", source: "youtube" }), "https://blindboxai.com");
  const beforeHeadClicks = recordedClicks;
  const beforeHeadBrowse = browseCalls;
  const approvedHead = await seriesHead(new Request(headUrl, { method: "HEAD" }));
  assertTrackedEbayRedirect(approvedHead);
  assert.ok(new URL(approvedHead.headers.get("location")).searchParams.get("customid").endsWith("ceqaheadxyoutube"));
  const blockedHead = await seriesHead(new Request(cases[0].request.url, { method: "HEAD" }));
  assert.equal(blockedHead.status, 409);
  assert.equal(blockedHead.headers.get("location"), null);
  assert.equal(recordedClicks, beforeHeadClicks);
  assert.equal(browseCalls, beforeHeadBrowse);
  for (const classification of ["bot", "prefetch", "head"]) {
    classifierMode = classification;
    const prior = recordedClicks;
    const beforeBrowse = browseCalls;
    for (const routeCase of cases) {
      const response = await routeCase.handler(routeCase.request);
      assert.equal(response.status, 204, classification + "/" + routeCase.name);
      assert.equal(response.headers.get("location"), null, classification + "/" + routeCase.name);
    }
    assert.equal(recordedClicks, prior, classification + " must not record a click");
    assert.equal(browseCalls, beforeBrowse, classification + " must not query the eBay Browse API");
  }
  classifierMode = "throw";

  // Missing OR malformed EPN campaign IDs must never redirect or count an
  // affiliate click. This executes the actual GET handlers with all calls mocked.
  const classicRoutes = cases.filter((entry) => ["series route", "buy-or-pass offer route"].includes(entry.name));
  for (const invalid of [undefined, "not-a-campaign", "123", "1234567890123456"]) {
    if (invalid === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = invalid;
    const before = recordedClicks;
    const badHead = await seriesHead(new Request(headUrl, { method: "HEAD" }));
    assert.equal(badHead.status, 503);
    assert.equal(badHead.headers.get("location"), null);
    for (const routeCase of classicRoutes) {
      const response = await routeCase.handler(routeCase.request);
      assert.equal(response.status, 503, String(invalid) + "/" + routeCase.name);
      assert.equal(response.headers.get("location"), null, routeCase.name);
    }
    assert.equal(recordedClicks, before, "invalid config must not record a click");
  }
});
