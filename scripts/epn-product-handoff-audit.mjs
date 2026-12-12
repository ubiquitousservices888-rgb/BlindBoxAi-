#!/usr/bin/env node
// Product-specific EPN handoff verification. Offline: no provider calls, clicks, or writes.
// This verifies exact catalog identity and tracked search-query construction;
// an eBay SEARCH result cannot guarantee an in-stock or exact listing.
import { allSeries } from "../lib/data.js";
import { resolveReadonlyEbayOutboundTarget } from "../lib/ebay-outbound-readonly.mjs";
import { figureHasUnreviewedIdentity } from "../lib/epn-figure-guard.mjs";
import { writeFileSync } from "node:fs";

export function inspectProductHandoff({ series, figure, kind = "active", resolver = resolveReadonlyEbayOutboundTarget }) {
  const url = new URL("https://blindboxai.com/api/out/ebay");
  url.searchParams.set("series", series.slug);
  url.searchParams.set("figure", figure.name);
  url.searchParams.set("kind", kind);
  url.searchParams.set("placement", "series_table");
  url.searchParams.set("itemSlug", figure.name);
  const result = resolver({ requestUrl: url.toString(), getSeriesFn: (slug) => slug === series.slug ? series : null });
  const invalid = figureHasUnreviewedIdentity(figure);
  if (invalid) return { series:series.slug, figure:figure.name, kind, ok:result.status === 409 && result.target === null, status:result.status, classification:"review-required" };
  if (result.status !== 302 || !result.target) return { series:series.slug, figure:figure.name, kind, ok:false, status:result.status, classification:result.reason || "no-target" };
  let target;
  try { target = new URL(result.target); } catch { return { series:series.slug, figure:figure.name, kind, ok:false, classification:"invalid-target" }; }
  const expected = [series.brand, series.name, figure.name].join(" ");
  const ok = target.origin === "https://www.ebay.com" && target.pathname === "/sch/i.html"
    && target.searchParams.get("_nkw") === expected
    && target.searchParams.get("customid") === result.customId
    && target.searchParams.get("campid") === process.env.NEXT_PUBLIC_EPN_CAMPID
    && (kind === "sold" ? target.searchParams.get("LH_Sold") === "1" : target.searchParams.get("LH_Sold") === null);
  return { series:series.slug, figure:figure.name, kind, ok, status:result.status, classification:ok?"verified-offline-search-link":"identity-or-tracking-mismatch" };
}

export function inspectCatalog(seriesRecords, { limit = 5000 } = {}) {
  const results = [];
  for (const series of seriesRecords) {
    for (const figure of series.figures || []) {
      for (const kind of ["active", "sold"]) {
        if (results.length >= limit) throw new Error("Catalog audit exceeded configured limit");
        results.push(inspectProductHandoff({ series, figure, kind }));
      }
    }
  }
  return { schema:"blindboxai.product-handoff/v1", scope:"offline", tested:results.length, failed:results.filter(x=>!x.ok).length, results };
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  // Offline synthetic campaign; never generates provider clicks.
  process.env.NEXT_PUBLIC_EPN_CAMPID = "5339000000";
  try {
    const report = inspectCatalog(allSeries());
    if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
    console.log("PRODUCT HANDOFF AUDIT " + report.tested + " offline cases, " + report.failed + " failures");
    for (const entry of report.results.filter(x=>!x.ok).slice(0,30)) console.log("FAIL " + entry.series + " / " + entry.figure + " / " + entry.kind + ": " + entry.classification);
    process.exitCode = report.failed ? 1 : 0;
  } finally {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = prior;
  }
}
