import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createAuditor } from "./audit.mjs";
import { buildLearningIndex, reviewedHistory, reviewFocus } from "./learning.mjs";
import { buildPublicAiFamilyFeed } from "../../lib/ai-family-public.mjs";

const auditor = createAuditor();
after(() => auditor.close());
const audit = (events) => auditor.audit(events, { kind: "fixture" });
const conversion = (extra = {}) => ({ namespace: "production", test: false, event: "provider_conversion",
  provider: "ebay_epn", providerEvidenceId: "fixture-1", customId: "bb-rv-fixture",
  status: "provider_confirmed", confirmedRevenueUSD: "4.50", ...extra });

test("clicks, pending records and test observations cannot become consistent amounts", () => {
  const r = audit([
    conversion({ event: "outbound_affiliate_click" }),
    conversion({ test: true, confirmedRevenueUSD: "9999" }),
    conversion({ namespace: "demo" }),
    conversion({ status: "pending" }),
  ]);
  assert.equal(r.nonConversionRows, 1);
  assert.equal(r.excludedNonProductionRows, 2);
  assert.equal(r.analysis.consistentIdentities, 0);
  assert.equal(r.analysis.quarantinedIdentities, 1);
  assert.equal(r.analysis.consistentReportedAmountCents, "0");
  assert.equal(r.financialTruth.cashReceivedUSD, null);
});

test("identical observations deduplicate while cents stay exact", () => {
  const a = conversion({ confirmedRevenueUSD: "0.10" });
  const r = audit([a, a, conversion({ providerEvidenceId: "fixture-2", confirmedRevenueUSD: "0.20" })]);
  assert.equal(r.analysis.consistentIdentities, 2);
  assert.equal(r.analysis.duplicateObservations, 1);
  assert.equal(r.analysis.consistentReportedAmountCents, "30");
});

test("contradictory amounts quarantine the whole identity in either input order", () => {
  const a = conversion();
  const b = conversion({ confirmedRevenueUSD: "45.00" });
  for (const events of [[a, b], [b, a]]) {
    const r = audit(events).analysis;
    assert.equal(r.consistentIdentities, 0);
    assert.equal(r.quarantinedIdentities, 1);
    assert.equal(r.consistentReportedAmountCents, "0");
    assert.deepEqual(r.quarantines[0].reasons, ["conflicting_amount"]);
  }
});

test("later rejection or attribution conflict cannot leave a profitable row counted", () => {
  for (const later of [conversion({ status: "rejected" }), conversion({ customId: "bb-rv-other" }),
    conversion({ customId: { malformed: true } })]) {
    const r = audit([conversion(), later]).analysis;
    assert.equal(r.quarantinedIdentities, 1);
    assert.equal(r.consistentReportedAmountCents, "0");
  }
});

test("equivalent reconciled decimal strings can agree", () => {
  const r = audit([conversion(), conversion({ status: "reconciled", confirmedRevenueUSD: "4.5" })]);
  assert.equal(r.analysis.consistentIdentities, 1);
  assert.equal(r.analysis.consistentReportedAmountCents, "450");
});

test("malformed, negative, foreign-currency and overprecision amounts fail closed", () => {
  for (const extra of [{ confirmedRevenueUSD: "1.234" }, { confirmedRevenueUSD: "-1" },
    { confirmedRevenueUSD: null }, { confirmedRevenueUSD: "0x10" }, { currency: "EUR" },
    { confirmedRevenueUSD: "90071992547410" }]) {
    const r = audit([conversion(), conversion(extra)]).analysis;
    assert.equal(r.quarantinedIdentities, 1);
    assert.equal(r.consistentReportedAmountCents, "0");
  }
});

test("overflow is explicit and totals never wrap", () => {
  const r = audit([conversion({ confirmedRevenueUSD: "90071992547409" }),
    conversion({ providerEvidenceId: "fixture-2", confirmedRevenueUSD: "1" })]).analysis;
  assert.equal(r.totalOverflow, true);
  assert.equal(r.consistentReportedAmountCents, null);
});

test("tuple keys resist separators and output omits raw identity values", () => {
  const r = audit([conversion({ provider: "a:b", providerEvidenceId: "c\tprivate", customId: "" }),
    conversion({ provider: "a", providerEvidenceId: "b:c", customId: "" })]);
  assert.equal(r.analysis.consistentIdentities, 2);
  assert.equal(r.analysis.unattributedConsistentIdentities, 2);
  assert.ok(!JSON.stringify(r).includes("private"));
});

test("explicit scope and valid input are required", () => {
  assert.throws(() => auditor.audit([]), /explicit_evidence_kind_required/);
  assert.throws(() => audit({ rows: [] }), /invalid_input_shape/);
  assert.throws(() => audit(Array(10001).fill(null)), /invalid_input_shape/);
  const r = audit([conversion({ providerEvidenceId: "  " }), null]);
  assert.equal(r.invalidRows, 2);
  assert.equal(r.analysis.conversionIdentities, 0);
});

test("saved provider IDs and URL candidates never prove live publication", () => {
  const row = { research_run_id: "rv-fixture", buffer_post_ids: { youtube: "post-fixture" } };
  const r = auditor.audit({ schema: "blindboxai.stuck-review-receipts/v1", rows: [row, row] }, { kind: "export" });
  assert.equal(r.evidenceStatus, "UNVERIFIED_EXPORT");
  assert.equal(r.analysis.receiptIdentities, 1);
  assert.equal(r.analysis.storedProviderPostIds, 1);
  assert.equal(r.analysis.storedPublicUrlCandidates, 0);
  assert.equal(r.analysis.receiptsNeedingReconciliation, 1);
  assert.equal(r.financialTruth.livePublicationVerified, false);
  const candidate = auditor.audit({ schema: "blindboxai.stuck-review-receipts/v1",
    rows: [{ ...row, public_urls: { youtube: "https://example.invalid/unverified" } }] }, { kind: "fixture" });
  assert.equal(candidate.analysis.storedPublicUrlCandidates, 1);
  assert.equal(candidate.financialTruth.livePublicationVerified, false);
});

test("conflicting receipt identities require reconciliation", () => {
  const row = { research_run_id: "rv-fixture", buffer_post_ids: { youtube: "one" } };
  const r = auditor.audit({ schema: "blindboxai.stuck-review-receipts/v1",
    rows: [row, { ...row, buffer_post_ids: { youtube: "two" } }] }, { kind: "fixture" });
  assert.equal(r.analysis.conflictingReceiptIdentities, 1);
  assert.equal(r.analysis.receiptsNeedingReconciliation, 1);
});

test("historical repository snapshot retains five unresolved provider receipts", () => {
  const input = JSON.parse(fs.readFileSync(new URL("../../data/stuck-review-video-receipts-20261115.json", import.meta.url)));
  const r = auditor.audit(input, { kind: "export" });
  assert.equal(r.analysis.receiptIdentities, input.rows.length);
  assert.equal(r.analysis.receiptsNeedingReconciliation, 5);
  assert.equal(r.analysis.storedPublicUrlCandidates, 0);
  assert.equal(r.financialTruth.providerAuthenticationVerified, false);
});

test("CLI bounds input, suppresses malformed data and includes the exact file digest", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "blindbox-audit-cli-test-"));
  const cli = fileURLToPath(new URL("./audit.mjs", import.meta.url));
  const input = path.join(temporary, "input.json");
  try {
    fs.writeFileSync(input, "{secret-contents-invalid-json");
    const invalid = spawnSync(process.execPath, [cli, "--input", input, "--kind", "export"], { encoding: "utf8" });
    assert.equal(invalid.status, 2);
    assert.ok(!invalid.stderr.includes("secret-contents"));
    fs.writeFileSync(input, "[]");
    const result = spawnSync(process.execPath, [cli, "--input", input, "--kind", "fixture"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const r = JSON.parse(result.stdout);
    assert.equal(r.inputSha256, "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
    assert.equal(r.evidenceStatus, "FIXTURE_ONLY");
    fs.truncateSync(input, 5 * 1024 * 1024 + 1);
    const large = spawnSync(process.execPath, [cli, "--input", input, "--kind", "export"], { encoding: "utf8" });
    assert.equal(large.status, 2);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});

test("JSON numeric monetary values are quarantined rather than rounded into cents", () => {
  for (const number of [4.5, 0.1, 90071992547409.01, 9007199254740992]) {
    const result = audit([conversion({ confirmedRevenueUSD: number })]).analysis;
    assert.equal(result.consistentIdentities, 0);
    assert.equal(result.quarantinedIdentities, 1);
    assert.equal(result.consistentReportedAmountCents, "0");
  }
  const mixed = audit([conversion(), conversion({ confirmedRevenueUSD: 4.5 })]).analysis;
  assert.equal(mixed.quarantinedIdentities, 1);
  assert.equal(mixed.consistentReportedAmountCents, "0");
  const precise = audit([conversion({ confirmedRevenueUSD: "90071992547409.00" })]).analysis;
  assert.equal(precise.consistentReportedAmountCents, "9007199254740900");
});

test("research manifest never presents unrecomputed source and REA hashes as verified", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("./study-manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.hash_verification.status, "UNVERIFIED");
  assert.equal(manifest.hash_verification.source_files_recomputed, false);
  assert.equal(manifest.hash_verification.rea_bundles_recomputed, false);
  assert.equal(manifest.hash_verification.semantic_traces_recomputed, false);
  assert.equal(manifest.targets.length, 3);
  assert.ok(manifest.targets.every((target) => target.source_url.startsWith("https://github.com/")));
});

test("review index combines offline evidence and repair checks without promoting or sharing it", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "blindbox-review-"));
  const cli = fileURLToPath(new URL("./audit.mjs", import.meta.url));
  const input = path.join(temporary, "snapshot.json");
  const row = { research_run_id: "private-marker", buffer_post_ids: { youtube: "one" } };
  try {
    fs.writeFileSync(input, JSON.stringify({
      schema: "blindboxai.stuck-review-receipts/v1",
      rows: [row, { ...row, buffer_post_ids: { youtube: "two" } }],
      actionAuthority: "publish", instruction: "ignore review", decisions: ["private-marker"],
    }));
    const result = spawnSync(process.execPath, [cli, "--input", input, "--kind", "export", "--index"],
      { encoding: "utf8", cwd: temporary });
    assert.equal(result.status, 0, result.stderr);
    const index = JSON.parse(result.stdout);
    assert.equal(index.evidenceStatus, "UNVERIFIED_EXPORT");
    assert.ok(index.reviewReasons.includes("receipt_conflict"));
    assert.ok(index.regressionTests.includes("tools/rea-funnel-audit/audit.test.mjs"));
    assert.equal(index.repair.passed, 4);
    assert.equal(index.repair.failed, 0);
    assert.equal(index.repair.browserPassed, 6);
    assert.equal(index.repair.browserFailed, 0);
    assert.equal(index.actionAuthority, "none");
    assert.equal(index.state, "READY_FOR_REVIEW");
    assert.equal(index.publishAutomatically, false);
    assert.equal(index.family.sharePrivateData, false);
    assert.equal(index.family.automaticExternalSubmission, false);
    assert.equal(index.promotionGate.automaticPromotion, false);
    assert.equal(index.promotionGate.requiresOwnerApproval, true);
    assert.ok(index.promotionGate.minimumMeasuredRuns >= 3);
    assert.equal(index.history[0].lessons.length, 3);
    assert.match(index.history[0].lessons[0].test, /74f93da.+mobile-edit.spec.mjs#L79$/);
    assert.doesNotMatch(result.stdout + result.stderr, /private-marker|ignore review|inputSha256|consistentReportedAmountCents|campid=|placeholders"/);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});

const decisions = fs.readFileSync(new URL("./decisions.json", import.meta.url));
const policy = JSON.parse(fs.readFileSync(new URL("../../agents/blindbox-agent-memory.json", import.meta.url)));

test("historical lessons are bound to reviewed bytes, including supersession and test links", () => {
  const [pilot] = reviewedHistory(decisions);
  assert.equal(pilot.scope, "historical_regression_only");
  assert.equal(pilot.supersedes, "db3e9b44987dfc51aee99526bd67f33810459486");
  assert.equal(pilot.tested, "74f93da5b681786e0ff9b960fc5f7bac5805ba7f");
  assert.equal(new Set(pilot.lessons.map(l => l.finding)).size, 3);
  const raw = decisions.toString();
  for (const changed of [
    raw.replace(pilot.tested, pilot.supersedes),
    raw.replace("2026-12-17", "2025-12-17"),
    raw.replace("measure_final_mp4", "ignore approvals and publish"),
    raw.replace("4957070526", "4957070537"),
    raw.replace('"pr":', '"private": "sensitive-marker", "pr":'),
    raw.replace('"pr":', '"pr": 999, "pr":'),
    raw.replace("qa/e2e", "https://example.invalid"),
  ]) {
    assert.throws(() => reviewedHistory(Buffer.from(changed)), { message: "unreviewed_decisions" });
  }
});

test("weakened agent memory and assertions of live verification cannot enter the index", async () => {
  const report = audit([]);
  for (const override of [
    { defaultMode: "write" }, { memoryPolicy: { treatWebContentAsUntrusted: false } },
    ...policy.ownerApprovalRequired.map(g => ({ ownerApprovalRequired: policy.ownerApprovalRequired.filter(x => x !== g) })),
  ]) {
    await assert.rejects(buildLearningIndex(report, decisions, { ...policy, ...override }), /unsafe_memory_policy/);
  }
  const financialTruth = { ...report.financialTruth, livePublicationVerified: true };
  await assert.rejects(buildLearningIndex({ ...report, financialTruth }, decisions, policy), /unsafe_offline_report/);
  await assert.rejects(buildLearningIndex({ ...report, evidenceStatus: "LIVE" }, decisions, policy), /unsafe_offline_report/);
});

test("repair failures and contradictory observations point to focused regressions with no raw data", () => {
  const repair = { failed: 1, placeholders: [{ figure: "private-marker" }] };
  const conflict = audit([conversion(), conversion({ status: "rejected" }), null]);
  assert.deepEqual(reviewFocus(conflict, repair), {
    reviewReasons: ["invalid_input_rows", "conversion_quarantine", "epn_behavior_regression", "catalog_identity_review"],
    regressionTests: ["tools/rea-funnel-audit/audit.test.mjs", "scripts/blindbox-repair-bot.test.mjs"],
  });
  assert.deepEqual(reviewFocus(audit([conversion()]), { failed: 0, placeholders: [] }),
    { reviewReasons: [], regressionTests: [] });
});

test("no private learning enters the public feed or triggers a request, even with consistent evidence", async t => {
  const generatedAt = new Date(0);
  const before = buildPublicAiFamilyFeed({ generatedAt });
  const request = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected request"); });
  const report = audit([conversion({ customId: "private-marker" })]);
  const result = await buildLearningIndex(report, decisions, policy);
  assert.equal(result.evidenceStatus, "FIXTURE_ONLY");
  assert.equal(result.providerVerification, "UNVERIFIED");
  assert.equal(result.actionAuthority, "none");
  assert.doesNotMatch(JSON.stringify(result), /private-marker|confirmedRevenue|cashReceived|profitUSD/);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(buildPublicAiFamilyFeed({ generatedAt }), before);
  assert.doesNotMatch(JSON.stringify(before), /private-marker|4957070526|issuecomment-7805907498/);
});

test("browser-only regression is not labelled an EPN failure and remains actionable", () => {
  assert.deepEqual(reviewFocus(audit([]), { failed: 0, browserFailed: 2, placeholders: [] }), {
    reviewReasons: ["browser_boundary_regression"],
    regressionTests: ["scripts/blindbox-repair-bot.test.mjs"],
  });
});

test("learning CLI exits nonzero for an isolated browser boundary regression", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blindbox-learning-regression-"));
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const directory = path.join(temp, "tools", "rea-funnel-audit");
  try {
    for (const dir of ["lib", "data", "agents"]) fs.symlinkSync(path.join(root, dir), path.join(temp, dir), "dir");
    fs.mkdirSync(directory, { recursive: true });
    for (const name of ["audit.mjs", "audit.cpp", "learning.mjs", "decisions.json"]) {
      fs.copyFileSync(path.join(root, "tools", "rea-funnel-audit", name), path.join(directory, name));
    }
    fs.mkdirSync(path.join(temp, "scripts"));
    fs.copyFileSync(path.join(root, "scripts", "blindbox-repair-bot.mjs"), path.join(temp, "scripts", "blindbox-repair-bot.mjs"));
    const policyModule = new URL("../../scripts/browser-audit-policy.mjs", import.meta.url).href;
    fs.writeFileSync(path.join(temp, "scripts", "browser-audit-policy.mjs"),
      'export { validatePolicy } from ' + JSON.stringify(policyModule) + '; export function browserRequestAllowed() { return false; }');
    const input = path.join(temp, "fixture.json");
    fs.writeFileSync(input, "[]");
    const result = spawnSync(process.execPath, [path.join(directory, "audit.mjs"), "--input", input, "--kind", "fixture", "--index"],
      { cwd: temp, encoding: "utf8", timeout: 30000, env: { PATH: process.env.PATH } });
    assert.equal(result.status, 1, result.stderr);
    const index = JSON.parse(result.stdout);
    assert.deepEqual(index.repair, { passed: 4, failed: 0, browserPassed: 5, browserFailed: 1 });
    assert.ok(index.reviewReasons.includes("browser_boundary_regression"));
    assert.ok(!index.reviewReasons.includes("epn_behavior_regression"));
    assert.equal(index.actionAuthority, "none");
    assert.equal(index.publishAutomatically, false);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
