#!/usr/bin/env node
// Product-specific EPN handoff verification. Offline: no provider calls, clicks, or writes.
// This verifies exact catalog identity and tracked search-query construction;
import { buildCustomId, parseAttribution } from "../lib/attribution.mjs";
// an eBay SEARCH result cannot guarantee an in-stock or exact listing.
import { allSeries, ebayOutboundPath, epnCustomId } from "../lib/data.js";
import { resolveReadonlyEbayOutboundTarget } from "../lib/ebay-outbound-readonly.mjs";
import { figureHasUnreviewedIdentity } from "../lib/epn-figure-guard.mjs";
import { auditEpnUrl } from "../lib/affiliate-policy.mjs";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function inspectProductHandoff({ series, figure, kind = "active", attribution = {}, resolver = resolveReadonlyEbayOutboundTarget }) {
  const url = new URL(ebayOutboundPath(series.slug, figure.name, kind, attribution), "https://blindboxai.com");
  const result = resolver({ requestUrl: url.toString(), getSeriesFn: (slug) => slug === series.slug ? series : null });
  const invalid = figureHasUnreviewedIdentity(figure);
  if (invalid) return { series:series.slug, figure:figure.name, kind, ok:result.status === 409 && result.target === null && result.reason === "figure-needs-review", status:result.status, classification:"review-required" };
  if (result.status !== 302 || !result.target) return { series:series.slug, figure:figure.name, kind, ok:false, status:result.status, classification:result.reason || "no-target" };
  let target;
  try { target = new URL(result.target); } catch { return { series:series.slug, figure:figure.name, kind, ok:false, classification:"invalid-target" }; }
  const expected = [series.brand, series.name, figure.name].join(" ");
  const campaign = url.searchParams.get("campaign");
  const source = url.searchParams.get("source");
  const tagged = Boolean(campaign || source);
  const expectedCustomId = tagged ? epnCustomId({ seriesSlug: series.slug, figure: figure.name, kind, placement: "series_table", campaignId: campaign || "", source: source || "none" }) : buildCustomId(parseAttribution({
    vertical: url.searchParams.get("vertical") || "bb", source: "none", itemSlug: figure.name,
  }));
  const ok = result.customId === expectedCustomId && (!tagged || (result.campaignId === (campaign || "") && result.outboundSource === (source || "none"))) && target.origin === "https://www.ebay.com" && target.pathname === "/sch/i.html"
    && target.searchParams.get("_nkw") === expected
    && target.searchParams.get("customid") === expectedCustomId
    && target.searchParams.get("campid") === process.env.NEXT_PUBLIC_EPN_CAMPID
    && auditEpnUrl(target, { kind, requireTracking: true }).ok
    && (kind === "sold" ? target.searchParams.get("LH_Sold") === "1" && target.searchParams.get("LH_Complete") === "1" : !target.searchParams.has("LH_Sold") && !target.searchParams.has("LH_Complete"));
  return { series:series.slug, figure:figure.name, kind, ok, status:result.status, classification:ok?"verified-offline-search-link":"identity-or-tracking-mismatch" };
}

export function inspectCatalog(seriesRecords, { limit = 5000, attribution = {} } = {}) {
  const results = [];
  for (const series of seriesRecords) {
    for (const figure of series.figures || []) {
      for (const kind of ["active", "sold"]) {
        if (results.length >= limit) throw new Error("Catalog audit exceeded configured limit");
        results.push(inspectProductHandoff({ series, figure, kind, attribution }));
      }
    }
  }
  return { schema:"blindboxai.product-handoff/v1", scope:"offline", tested:results.length, verified:results.filter(x=>x.ok && x.classification==="verified-offline-search-link").length, reviewRequired:results.filter(x=>x.ok && x.classification==="review-required").length, failed:results.filter(x=>!x.ok).length, results };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  // Offline synthetic campaign; never generates provider clicks.
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339000000";
  try {
    const records = allSeries();
    const untagged = inspectCatalog(records);
    const tagged = inspectCatalog(records, { attribution: { campaignId: "qa-fixture", source: "youtube" } });
    const report = { schema: "blindboxai.product-handoff/v2", scope: "offline", tested: untagged.tested + tagged.tested, verified: untagged.verified + tagged.verified, reviewRequired: untagged.reviewRequired + tagged.reviewRequired, failed: untagged.failed + tagged.failed, runs: { untagged, tagged } };
    if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
    console.log("PRODUCT HANDOFF AUDIT " + report.tested + " offline cases, " + report.verified + " verified search links, " + report.reviewRequired + " review-required (blocked), " + report.failed + " failures");
    for (const entry of [...untagged.results, ...tagged.results].filter(x=>!x.ok).slice(0,30)) console.log("FAIL " + entry.series + " / " + entry.figure + " / " + entry.kind + ": " + entry.classification);
    process.exitCode = report.failed ? 1 : 0;
  } finally {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = prior;
  }
}
