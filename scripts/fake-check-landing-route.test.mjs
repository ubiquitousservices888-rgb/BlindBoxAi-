import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { gumroadClickPayload } from "../lib/gumroad-click-attribution.mjs";

const page = fs.readFileSync(new URL("../app/go/fake-check/page.jsx", import.meta.url), "utf8");
const embeds = fs.readFileSync(new URL("../app/_components/FakeCheckGumroadEmbeds.jsx", import.meta.url), "utf8");

test("owned route renders its tracked product component without forcing request-time rendering", () => {
  assert.doesNotMatch(page, /export const dynamic\s*=\s*["']force-dynamic["']/);
  assert.match(page, /<FakeCheckGumroadEmbeds\s*\/>/);
  assert.match(page, /\$7 · 13-page PDF/);
  assert.match(page, /11 side-by-side real-vs-fake drawings/);
  assert.match(page, /printable one-page checklist/);
  assert.match(page, /\$29, 3 volumes in EPUB \+ PDF, 35 chapters/);
});

test("disclosures sit adjacent to claims and no unsupported promises appear", () => {
  const section = (label) => page.match(new RegExp('<section[^>]*aria-label="' + label + '"[^>]*>([\\s\\S]*?)</section>'))?.[1] || "";
  assert.match(section("What is inside"), /<p[^>]*>\s*<strong>\$7 · 13-page PDF \(US Letter\)<\/strong> with printable checklist\. Educational only;\s*not an authentication certificate\. BlindBoxAI is independent and not affiliated with\s+Pop Mart, The Pokémon Company, Nintendo, or eBay\.[\s\S]*?official verification steps and images before buying\.\s*<\/p>/);
  assert.match(section("Get the guides"), /<p[^>]*>\s*Checkout is completed securely on Gumroad\. The Sports Card Collecting Series\s*\(\$29, 3 volumes in EPUB \+ PDF, 35 chapters\)[\s\S]*?<\/p>\s*<FakeCheckGumroadEmbeds\s*\/>/);
  assert.match(page, /<p[^>]*>\s*BlindBoxAI may earn a commission from qualifying eBay purchases linked from series pages\.\s*Gumroad products above are sold by Ubiquitous Services on Gumroad\.\s*<\/p>/);
  assert.doesNotMatch(page, /guaranteed authentic|guaranteed results|best guide|verified delivery|earn a commission from qualifying Gumroad/);
});

test("route CTAs flow through the tracked Gumroad embeds", () => {
  assert.match(embeds, /data-bb-gumroad-product="true"/);
  assert.match(embeds, /Get the \$7 Fake-Check Field Guide/);
  assert.match(embeds, /Get the \$29 Sports Card Series/);
});

const analytics = fs.readFileSync(new URL("../app/_components/CoreAnalytics.jsx", import.meta.url), "utf8");
const route = fs.readFileSync(new URL("../app/api/analytics/event/route.js", import.meta.url), "utf8");
const edge = fs.readFileSync(new URL("../supabase/functions/distribution-telemetry/index.ts", import.meta.url), "utf8");

test("marked Gumroad clicks never read attribution or emit events before trust and consent", () => {
  const start = analytics.indexOf('if (anchor.hasAttribute("data-bb-gumroad-product"))');
  const end = analytics.indexOf('if (!href.startsWith("/"))', start);
  assert.ok(start >= 0 && end > start);
  const run = new vm.Script("(() => {" + analytics.slice(start, end) + "})()");
  for (const [trusted, allowed, consent, expected] of [
    [false, true, true, 0], [true, false, true, 0],
    [true, true, false, 0], [true, true, true, 1],
  ]) {
    let lookups = 0;
    const emitted = [];
    const record = (event, payload) => emitted.push([event, payload.product_id]);
    run.runInNewContext({
      anchor: { hasAttribute: () => true, getAttribute: () => "true" },
      event: { isTrusted: trusted }, allowed, isAnalyticsConsentGranted: () => consent,
      href: "https://ubiquity6.gumroad.com/l/bjfpgf",
      window: { location: { pathname: "/go/fake-check", search: "?source=youtube" } },
      currentAttribution: () => { lookups++; return { vertical: "bb" }; },
      gumroadClickPayload, track: record, capturePostHogEvent: record, captureFirstParty: record,
    });
    assert.equal(lookups, expected);
    assert.deepEqual(emitted, expected ? Array(3).fill(["commerce_intent_click", "bjfpgf"]) : []);
  }
});

test("exact owner product click intent survives route and existing edge metadata insert", async () => {
  const routeJS = route.replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, "");
  const cleanStart = edge.indexOf("function clean(");
  const cleanEnd = edge.indexOf("function clientKey(", cleanStart);
  const eventStart = edge.indexOf("async function recordEvent(");
  const eventEnd = edge.indexOf("async function recordProviderEvidence(", eventStart);
  assert.ok(cleanStart >= 0 && cleanEnd > cleanStart && eventStart >= 0 && eventEnd > eventStart);
  const edgeJS = (edge.slice(cleanStart, cleanEnd) + edge.slice(eventStart, eventEnd))
    .replaceAll(": unknown", "").replace("const result: Record<string, unknown>", "const result")
    .replace("value as Record<string, unknown>", "value").replace("body: any", "body");
  for (const [event, destination, product_id, expected] of [
    ["commerce_intent_click", "gumroad_direct", "bjfpgf", "bjfpgf"],
    ["commerce_intent_click", "gumroad_direct", "fxloos", "fxloos"],
    ["commerce_intent_click", "gumroad_direct", "foreign", undefined],
    ["commerce_intent_click", "gumroad_direct", ["bjfpgf"], undefined],
    ["commerce_intent_click", "ebay_affiliate", "bjfpgf", undefined],
    ["page_view", "gumroad_direct", "bjfpgf", undefined],
  ]) {
    let row;
    const edgeContext = vm.createContext({
      db: { from: (table) => {
        assert.equal(table, "analytics_events");
        return { insert: async (value) => { row = value; return { error: null }; } };
      } },
      json: (body, status) => ({ body, status }),
      console,
    });
    new vm.Script(edgeJS).runInContext(edgeContext);
    const recordAnalyticsEvent = (value) => {
      edgeContext.input = value;
      return new vm.Script("recordEvent(input)").runInContext(edgeContext);
    };
    const routeContext = vm.createContext({
      recordAnalyticsEvent,
      NextResponse: { json: (body, options) => ({ body, status: options.status }) },
      console,
      request: {
        headers: { get: () => "application/json" },
        json: async () => ({ event, destination, product_id, utmSource: "youtube", metadata: { confirmed: true } }),
      },
    });
    const result = await new vm.Script(routeJS + "\nPOST(request)").runInContext(routeContext);
    assert.equal(result.status, 202);
    assert.equal(row.metadata.product_id, expected);
    assert.equal(row.metadata.utmSource, "youtube");
    assert.equal(row.metadata.confirmed, undefined);
    assert.equal(row.pii_stored, false);
  }
});
