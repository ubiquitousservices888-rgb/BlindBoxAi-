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
test("wrong product target must fail rather than count as valid", () => {
  const output=inspectProductHandoff({series:fixture,figure:fixture.figures[0],resolver:()=>({
    status:302,target:"https://www.ebay.com/sch/i.html?_nkw=Wrong+Item&campid=5339000000&customid=wrong",customId:"wrong"
  })});
  assert.equal(output.ok,false);
  assert.equal(output.classification,"identity-or-tracking-mismatch");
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
  const customId = "fixture";
  process.env.NEXT_PUBLIC_EPN_CAMPID = campid;
  try {
    const check = (kind, mutate) => {
      const target = new URL(buildEbaySearchUrl({ query: "POP MART Collection Figure Alpha", kind, campid, customId }));
      mutate?.(target);
      return inspectProductHandoff({ series: fixture, figure: fixture.figures[0], kind,
        resolver: () => ({ status: 302, target: target.href, customId }) }).ok;
    };
    assert.equal(check("active"), true);
    assert.equal(check("sold"), true);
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
