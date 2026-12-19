import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/series/[slug]/page.jsx", import.meta.url), "utf8");

test("the paired active offer anchor precedes the paired sold-research anchor", () => {
  assert.match(page, /const identityReviewed = !figureHasUnreviewedIdentity\(f\);/);
  assert.match(page, /const verified = Boolean\(marketRecord\) && identityReviewed;/);
  const block = page.match(/\{identityReviewed\s*\?\s*<div style=\{\{ display: "flex", flexDirection: "column", gap: "6px" \}\}>([\s\S]*?)<\/div>\s*:\s*<span className="nodata">Listing links unavailable until figure evidence is reviewed<\/span>\}/)?.[1];
  assert.ok(block, "identity gate must enclose both links and its denied branch");
  assert.equal(block.match(/<a className="ebay"/g)?.length, 2);
  const active = block.search(/\{verified\s*\?\s*<a className="ebay" href=\{ebayOutboundPath\(s\.slug, f\.name, "active", attribution\)\} target="_blank" rel="sponsored nofollow noopener">\s*Shop active listings on eBay ↗\s*<\/a>\s*:\s*<span className="nodata">Active listing links require reviewed market evidence<\/span>\}/);
  const sold = block.search(/<a className="ebay" href=\{ebayOutboundPath\(s\.slug, f\.name, "sold", attribution\)\} target="_blank" rel="sponsored nofollow noopener">\s*Check completed sales on eBay ↗\s*<\/a>/);
  assert.ok(active >= 0 && sold > active, "active purchase is market-gated and precedes identity-reviewed sold research");
  assert.equal(page.match(/ebayOutboundPath\(s\.slug, f\.name, "active", attribution\)/g)?.length, 1);
  assert.equal(page.match(/ebayOutboundPath\(s\.slug, f\.name, "sold", attribution\)/g)?.length, 1);
  assert.match(page, /const liveListingsEligible = s\.figures\.length > 0 && s\.figures\.every\(f => !figureHasUnreviewedIdentity\(f\) && verifiedByFigure\.has\(f\.name\)\);/);
  assert.match(page, /\{liveListingsEligible && <LiveEbayListings seriesSlug=\{s\.slug\} campaignId=\{campaignId\} source=\{source\} \/>\}/);
  assert.equal(page.match(/<LiveEbayListings /g)?.length, 1);
});

test("on-site sold evidence stays visible independently of merchant buttons", () => {
  assert.match(page, /<h2>Resale prices <span className="k">US-SOLD<\/span><\/h2>/);
  assert.match(page, /<table className="ptable">/);
  assert.match(page, /marketRecord\.completedSaleCount/);
  assert.match(page, />Evidence note<\/summary>/);
});

test("affiliate disclosure and honest value claims remain intact", () => {
  assert.match(page, /Disclosure: As an eBay Partner, BlindBoxAI may earn a commission from qualifying purchases/);
  assert.match(page, /rel="sponsored nofollow noopener"/);
  assert.doesNotMatch(page, /\bguarantee(?:d|s)?\s+(?:value|profit|returns?|income|commission|resale|earnings?)\b|\b(?:risk[- ]free|100% guaranteed)\s+(?:profit|return|value)\b|\bbuy now for guaranteed value\b/i);
});
