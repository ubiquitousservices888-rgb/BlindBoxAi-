import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { reportingStatus } from "../lib/owner-dashboard.js";
import { money, numberOrStatus } from "../lib/revenue-status.mjs";

test("missing affiliate reporting remains unknown rather than zero", () => {
  const status = reportingStatus();
  assert.equal(status.epn.status, "Reporting not connected");
  assert.equal(status.epn.orders, null);
  assert.equal(status.epn.earnings, null);
  assert.equal(status.epn.epc, null);
  assert.match(status.amazon.status, /amazon report not imported/i);
  assert.equal(status.amazon.orders, null);
  assert.equal(status.amazon.earnings, null);
  assert.equal(status.amazon.epc, null);
});

test("connected Amazon reporting preserves network metrics", () => {
  const status = reportingStatus(null, {
    status: "Connected from Amazon Associates report",
    orders: 3,
    earnings: 4.25,
    epc: 0.85,
    networkClicks: 5,
    importedAt: "2026-09-07T12:00:00.000Z",
    source: "amazon_associates_report",
  });
  assert.equal(status.amazon.orders, 3);
  assert.equal(status.amazon.earnings, 4.25);
  assert.equal(status.amazon.epc, 0.85);
  assert.equal(status.amazon.networkClicks, 5);
});

test("dashboard formatters never render missing reporting as zero", () => {
  assert.equal(money(null), "Not connected");
  assert.equal(money(undefined), "Not connected");
  assert.equal(money(undefined, "Unavailable in this report"), "Unavailable in this report");
  assert.equal(numberOrStatus(null), "Not connected");
  assert.equal(money(0), "$0.00");
  assert.equal(numberOrStatus(0), "0");
});

test("imported provider results are foregrounded while diagnostic signals remain accessible", () => {
  const dashboard = readFileSync(new URL("../app/owner-dashboard/RevenueSummaryClient.jsx", import.meta.url), "utf8");
  assert.match(dashboard, /Imported provider-report results/);
  const imported = dashboard.indexOf('Imported provider-report results');
  const warning = dashboard.indexOf('{epn.warning ? <p role="status"><strong>Report warning:</strong> {epn.warning}</p> : null}');
  assert.doesNotMatch(dashboard, /Verified business results|Verified provider-report results only/);
  const detailsStart = dashboard.indexOf('<details style={{ marginTop: 12 }}>');
  const detailsEnd = dashboard.indexOf('</details>', detailsStart);
  assert.ok(imported >= 0 && imported < warning && warning < detailsStart && detailsStart < detailsEnd);
  const diagnostics = dashboard.slice(detailsStart, detailsEnd);
  for (const marker of ['Internal reporting diagnostics and reconciliation', 'epn.matchedClicks', 'epn.buckets', 'epn.payoutTiming', 'amazon.payoutTiming']) {
    assert.ok(diagnostics.includes(marker), marker + ' must be inside diagnostics');
    assert.equal(dashboard.split(marker).length, diagnostics.split(marker).length, marker + ' must not appear outside diagnostics');
  }
  for (const label of ['BlindBoxAI-tagged EPN clicks (not revenue):', 'Network-reported commissions by classification (diagnostic only):']) {
    assert.ok(diagnostics.includes(label), label + ' must be inside diagnostics');
    assert.equal(dashboard.split(label).length - 1, 1, label + ' must be rendered only once');
  }
  assert.doesNotMatch(diagnostics, /epn\.warning/);
  assert.match(dashboard, /Internal reporting diagnostics and reconciliation/);
  assert.match(dashboard, /<details style=\{\{ marginTop: 12 \}\}>/);
  assert.match(dashboard, /commissions are not bank payouts or net profit/);
  assert.match(dashboard, /Missing data stays unavailable rather than becoming \$0/);
  // The live-report response is stored in epnLive, not the import's data variable.
  // Both display paths must be explicitly gated by the provider's reconciliation flag.
  assert.match(dashboard, /epnLive\.reconciliationRequired \? "Withheld pending historical reconciliation" : money\(epnLive\.matchedApprovedEarningsUSD, UNAVAILABLE_IN_REPORT\)/);
  assert.match(dashboard, /epnLive\.reconciliationRequired \? "Required before financial totals are used" : "Not triggered by this report; older periods remain unchecked"/);
  assert.doesNotMatch(dashboard, /data\.reconciliationRequired/);
});
