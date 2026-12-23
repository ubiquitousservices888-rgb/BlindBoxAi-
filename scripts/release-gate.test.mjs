import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";

import {
  auditEpnUrl,
  buildEbaySearchUrl,
  shouldUseSkimlinks,
} from "../lib/affiliate-policy.mjs";

const campid = "5339000000";
const customId = "bb1sreleasegatefexamplekactivepseries";
const collectibleQueries = [
  "POP MART Labubu",
  "POP MART HIRONO",
  "POP MART SKULLPANDA",
  "SMISKI Series 1",
  "tokidoki Unicorno",
];

test("Skimlinks excludes eBay and its subdomains", () => {
  assert.equal(shouldUseSkimlinks("https://ebay.com/sch/i.html?_nkw=blind+box"), false);
  assert.equal(shouldUseSkimlinks("https://www.ebay.com/sch/i.html?_nkw=blind+box"), false);
  assert.equal(shouldUseSkimlinks("https://deals.ebay.com/item"), false);
});

test("Skimlinks exclusion does not match lookalike hosts", () => {
  assert.equal(shouldUseSkimlinks("https://ebay.com.example.org/item"), true);
  assert.equal(shouldUseSkimlinks("https://example.org/ebay.com/item"), true);
});

test("active-listing EPN URL has tracking and no sold filters", () => {
  for (const query of collectibleQueries) {
    const url = buildEbaySearchUrl({ query, kind: "active", campid, customId });
    assert.deepEqual(auditEpnUrl(url, { kind: "active" }), { ok: true, reasons: [] });
    assert.equal(new URL(url).searchParams.has("LH_Sold"), false);
    assert.equal(new URL(url).searchParams.has("LH_Complete"), false);
  }
});

test("sold-comps EPN URL is isolated from the active buyer path", () => {
  for (const query of collectibleQueries) {
    const url = buildEbaySearchUrl({ query, kind: "sold", campid, customId });
    assert.deepEqual(auditEpnUrl(url, { kind: "sold" }), { ok: true, reasons: [] });
    assert.equal(new URL(url).searchParams.get("LH_Sold"), "1");
    assert.equal(new URL(url).searchParams.get("LH_Complete"), "1");
  }
});

test("untracked and malformed EPN URLs fail the release audit", () => {
  const untracked = buildEbaySearchUrl({ query: "tokidoki Unicorno", kind: "active" });
  assert.equal(auditEpnUrl(untracked, { kind: "active" }).ok, false);
  assert.throws(
    () => buildEbaySearchUrl({ query: "SMISKI", kind: "active", campid: "replace-me", customId }),
    /campid/,
  );
});

test("EPN customid cannot exceed eBay's limit", () => {
  assert.throws(
    () => buildEbaySearchUrl({ query: "POP MART HIRONO", kind: "active", campid, customId: "x".repeat(257) }),
    /customid/,
  );
});

test("Macaron smoke uses only bounded first-party HEAD requests and rejects obsolete names", async () => {
  const { verifyMacaronAffiliateDestinations } = await import("./qa-macaron-affiliate.mjs");
  const figures = ["Sesame Bean", "Sea Salt Coconut", "Green Grape", "Lychee Berry", "Soymilk", "Toffee", "Chestnut Cocoa"];
  const href = figure => "/api/out/ebay?" + new URLSearchParams({
    series: "labubu-the-monsters-exciting-macaron", figure, kind: "sold",
    placement: "series_table", itemSlug: figure,
  }).toString();
  const html = figures.map(figure => '<a href="' + href(figure).replaceAll("&", "&amp;") + '">Sold comps</a>').join("");
  const requests = [];
  const fetchFn = async (url, options) => {
    const target = new URL(url);
    requests.push(target.searchParams.get("figure"));
    assert.equal(target.origin, "https://blindboxai.com");
    assert.equal(target.pathname, "/api/out/ebay");
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "manual");
    assert.ok(options.signal instanceof AbortSignal);
    const figure = target.searchParams.get("figure");
    if (figure === "Blueberry Macaron") return new Response(null, { status: 404 });
    const location = buildEbaySearchUrl({
      query: "POPMART (Labubu) The Monsters: Exciting Macaron " + figure,
      kind: "sold", campid, customId: "bb.none." + figure.toLowerCase().replaceAll(" ", "-"),
    });
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  };
  assert.deepEqual(await verifyMacaronAffiliateDestinations(html, fetchFn), { verified: 7, retiredRejected: 1 });
  assert.deepEqual(requests, [...figures, "Blueberry Macaron"]);
  await assert.rejects(verifyMacaronAffiliateDestinations(html.replace("figure=Sesame+Bean", "figure=Blueberry+Macaron"), fetchFn), /catalog/i);
  await assert.rejects(verifyMacaronAffiliateDestinations(html.replace('href=', 'data-href='), fetchFn), /catalog/i);
  await assert.rejects(verifyMacaronAffiliateDestinations(html + html, fetchFn), /catalog/i);
  const appendAnchor = (value, attribute = "href") => html + '<a ' + attribute + '="' + value.replaceAll("&", "&amp;") + '">Unexpected</a>';
  for (const unexpected of [
    href("Toffee").replace("kind=sold", "kind=invalid"),
    href("Toffee").replace("labubu-the-monsters-exciting-macaron", "wrong-series"),
    "/api/out/ebay",
    "https://example.invalid" + href("Toffee"),
    "https://[invalid" + href("Toffee"),
    href("Blueberry Macaron").replace("kind=sold", "kind=active"),
    href("Toffee").replace("kind=sold", "kind=active").replace("placement=series_table", "placement=unknown"),
  ]) {
    await assert.rejects(verifyMacaronAffiliateDestinations(appendAnchor(unexpected), fetchFn), /catalog/i);
  }
  await assert.rejects(verifyMacaronAffiliateDestinations(appendAnchor(href("Toffee"), "data-href"), fetchFn), /catalog/i);
  await assert.rejects(verifyMacaronAffiliateDestinations(html + "<a href='/api/out/ebay?kind=wrong'>Bad</a>", fetchFn), /catalog/i);
  await assert.rejects(verifyMacaronAffiliateDestinations(html + "<a href=/api/out/ebay>Bad</a>", fetchFn), /catalog/i);
  await assert.rejects(verifyMacaronAffiliateDestinations(html + '<a href="/api/out/ebay&#63;kind=wrong">Bad</a>', fetchFn), /catalog/i);
  assert.equal(requests.length, 8, "invalid rendered catalog never starts network checks");
  const active = href("Toffee").replace("kind=sold", "kind=active");
  assert.deepEqual(await verifyMacaronAffiliateDestinations(appendAnchor(active), fetchFn), { verified: 7, retiredRejected: 1 });
  assert.deepEqual(requests.slice(8), [...figures, "Blueberry Macaron"], "valid active anchor is not requested");
  const countBeforeDuplicate = requests.length;
  await assert.rejects(verifyMacaronAffiliateDestinations(appendAnchor(active) + '<a href="' + active.replaceAll("&", "&amp;") + '">Duplicate</a>', fetchFn), /catalog/i);
  assert.equal(requests.length, countBeforeDuplicate);

  const cacheHeader = value => async (url, options) => {
    const result = await fetchFn(url, options);
    return result.status === 302
      ? new Response(null, { status: 302, headers: { Location: result.headers.get("location"), "Cache-Control": value } })
      : result;
  };
  for (const value of ["not-no-store", "no-store=1", "max-age=86400, extension=\"a,no-store,b\"", "public, max-age=3600"]) {
    await assert.rejects(verifyMacaronAffiliateDestinations(html, cacheHeader(value)), /destination/i);
  }
  assert.deepEqual(await verifyMacaronAffiliateDestinations(html, cacheHeader("private, NO-STORE, max-age=0")),
    { verified: 7, retiredRejected: 1 });

  for (const mutate of [
    url => url.replace("www.ebay.com", "www.ebay.com.example.org"),
    url => url.replace("Sesame+Bean", "Toffee"),
    url => url.replace("LH_Sold=1", "LH_Sold=0"),
    url => url + "&customid=duplicate",
    url => url.replace("bb.none.sesame-bean", "bb.none.toffee"),
    url => url + "&unexpected=1",
    url => url.replace("https://", "https://credential@"),
  ]) {
    const broken = async (url, options) => {
      const result = await fetchFn(url, options);
      return new Response(null, { status: 302, headers: { Location: mutate(result.headers.get("location")), "Cache-Control": "no-store" } });
    };
    await assert.rejects(verifyMacaronAffiliateDestinations(html, broken), /destination/i);
  }
  await assert.rejects(verifyMacaronAffiliateDestinations(html, async (url, options) => {
    const result = await fetchFn(url, options);
    return result.status === 404 ? new Response(null, { status: 302, headers: { Location: "https://example.invalid" } }) : result;
  }), /retired/i);
  // A real disposable HTTP redirect target must never receive a follow-up request.
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ method: request.method, path: request.url });
    response.writeHead(302, { Location: "/must-not-follow", "Cache-Control": "no-store" });
    response.end();
  });
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  try {
    await assert.rejects(verifyMacaronAffiliateDestinations(html, (url, options) => {
      assert.equal(new URL(url).origin, "https://blindboxai.com");
      return fetch("http://127.0.0.1:" + server.address().port + "/fixture", options);
    }), /destination/i);
    assert.deepEqual(seen, [{ method: "HEAD", path: "/fixture" }]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  await assert.rejects(verifyMacaronAffiliateDestinations(html, async () => { throw new Error("PRIVATE URL OR ERROR"); }), error => {
    assert.match(error.message, /request failed/i);
    assert.doesNotMatch(error.message, /PRIVATE/);
    return true;
  });
});
