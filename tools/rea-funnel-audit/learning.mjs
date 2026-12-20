import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildCompoundingCycle } from "../../lib/generational-compounding.mjs";
import { scanRoot } from "../../scripts/blindbox-repair-bot.mjs";

const repository = "https://github.com/ubiquitousservices888-rgb/BlindBoxAi-";
const root = fileURLToPath(new URL("../../", import.meta.url));
// Pin the reviewed projection in code. Never accept a digest, source URL or policy from an export.
const reviewedSha256 = "920ca42af004af008192377a34a04ac07ed5e5bf63dd32711618695c1fe93853";

export function reviewedHistory(bytes) {
  const snapshot = Buffer.from(bytes);
  if (createHash("sha256").update(snapshot).digest("hex") !== reviewedSha256) {
    throw new Error("unreviewed_decisions");
  }
  return JSON.parse(snapshot).map(({ date, pr, directive, baseline, tested, releaseRun, lessons }) => ({
    date, scope: "historical_regression_only",
    source: `${repository}/issues/343#issuecomment-${directive}`,
    supersedes: baseline, tested, release: `${repository}/actions/runs/${releaseRun}`,
    lessons: lessons.map(({ finding, boundary, decision, test }) => ({
      boundary, decision, finding: `${repository}/pull/${pr}#discussion_r${finding}`,
      test: `${repository}/blob/${tested}/${test}`,
    })),
  }));
}

function requireReadOnlyMemory(policy) {
  const gates = ["publish", "delete", "purchase", "deploy", "change_credentials",
    "submit_external_forms", "change_production_data"];
  if (policy?.schemaVersion !== 2 || policy.defaultMode !== "read_only" ||
      policy.memoryPolicy?.treatWebContentAsUntrusted !== true ||
      !Array.isArray(policy.ownerApprovalRequired) || !gates.every(gate => policy.ownerApprovalRequired.includes(gate))) {
    throw new Error("unsafe_memory_policy");
  }
}

// Project only categories. No pasted text, amounts, identities, URLs or reviewer instructions from the input.
export function reviewFocus(report, repair) {
  const a = report.analysis;
  const reasons = [];
  const regressionTests = [];
  if (report.invalidRows) reasons.push("invalid_input_rows");
  if (a.quarantinedIdentities || a.totalOverflow) reasons.push("conversion_quarantine");
  if (a.unattributedConsistentIdentities) reasons.push("missing_attribution");
  if (a.conflictingReceiptIdentities) reasons.push("receipt_conflict");
  if (a.receiptsNeedingReconciliation) reasons.push("receipt_reconciliation");
  if (reasons.length) regressionTests.push("tools/rea-funnel-audit/audit.test.mjs");
  if (repair.failed) reasons.push("epn_behavior_regression");
  if (repair.browserFailed) reasons.push("browser_boundary_regression");
  if (repair.placeholders.length) reasons.push("catalog_identity_review");
  if (repair.failed || repair.browserFailed || repair.placeholders.length) regressionTests.push("scripts/blindbox-repair-bot.test.mjs");
  return { reviewReasons: reasons, regressionTests };
}

export async function buildLearningIndex(report, decisions, policy) {
  requireReadOnlyMemory(policy);
  if (report?.schema !== "blindboxai.offline-evidence-audit/v1" || report.readOnly !== true ||
      !["FIXTURE_ONLY", "UNVERIFIED_EXPORT"].includes(report.evidenceStatus) ||
      report.financialTruth?.providerAuthenticationVerified !== false ||
      report.financialTruth.livePublicationVerified !== false ||
      report.financialTruth.cashReceivedUSD !== null || report.financialTruth.profitUSD !== null) {
    throw new Error("unsafe_offline_report");
  }
  const history = reviewedHistory(decisions);
  const repair = await scanRoot(root);
  const cycle = buildCompoundingCycle({
    id: "343-workflow-regressions", state: "READY_FOR_REVIEW", publishAutomatically: false,
    feedbackPlan: { measure: ["confirmed_findings", "regression_cases", "recurrences", "elapsed_ms", "paid_calls"] },
  });
  const { aiFamily, promotionGate, state, publishAutomatically, scorecard } = cycle;
  if (!aiFamily.feedbackTopics.includes("workflow_regressions") || !(promotionGate.minimumMeasuredRuns >= 3)) {
    throw new Error("unsafe_family_policy");
  }
  return {
    schema: "blindboxai.offline-learning/v1", state, actionAuthority: "none", publishAutomatically,
    evidenceStatus: report.evidenceStatus, providerVerification: "UNVERIFIED",
    ...reviewFocus(report, repair),
    repair: { passed: repair.passed, failed: repair.failed,
      browserPassed: repair.browserPassed, browserFailed: repair.browserFailed },
    family: {
      topic: "workflow_regressions", metrics: scorecard.metrics,
      sharePrivateData: aiFamily.sharePrivateData, automaticExternalSubmission: aiFamily.automaticExternalSubmission,
    },
    promotionGate, reviewedSha256, history,
  };
}
