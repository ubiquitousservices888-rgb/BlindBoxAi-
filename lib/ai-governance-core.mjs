/**
 * Portable, fail-closed governance decision layer.
 * Side effects are performed only by caller-supplied, trusted adapters.
 * A production adapter MUST provide an atomic durable claim store and an
 * independently verified approval authority. No implicit approval fallback.
 */
export const GOVERNANCE_VERSION = "0.2.0";
export const SENSITIVE_CAPABILITIES = Object.freeze([
  "spend", "publish", "send", "billing", "secrets", "production-deploy",
]);
const valid = value => typeof value === "string" && value.trim().length > 0 && value.length <= 128;
export function evaluateCommand(command, policy = {}) {
  if (!command || typeof command !== "object" || Array.isArray(command) ||
      !valid(command.id) || !valid(command.projectId) || !valid(command.capability) ||
      !valid(command.resourceKey) || !Array.isArray(policy.allowedCapabilities) ||
      !policy.allowedCapabilities.includes(command.capability) ||
      policy.projectId !== command.projectId) {
    return { allowed: false, reason: "invalid-or-unauthorized-command" };
  }
  return { allowed: true, reason: "policy-allowed" };
}
/**
 * claim({projectId,id,resourceKey}) atomically returns true only for the
 * first command, and false for duplicate IDs or conflicting resource locks.
 * Never release a claim merely because an executor fails: reconcile first.
 */
export function createWheel({ policy, executors, claimStore, verifyApproval } = {}) {
  return {
    async dispatch(command) {
      const decision = evaluateCommand(command, policy);
      if (!decision.allowed) return { status: "blocked", reason: decision.reason };
      const executor = executors?.[command.capability];
      if (typeof executor !== "function" || typeof claimStore?.claim !== "function") {
        return { status: "blocked", reason: "trusted-adapter-required" };
      }
      if (SENSITIVE_CAPABILITIES.includes(command.capability)) {
        if (typeof verifyApproval !== "function") return { status: "blocked", reason: "approval-verifier-required" };
        let approved = false;
        try {
          approved = await verifyApproval({
            projectId: command.projectId, id: command.id,
            capability: command.capability, resourceKey: command.resourceKey,
            approvalRef: command.approvalRef,
          });
        } catch { /* fail closed */ }
        if (approved !== true) return { status: "blocked", reason: "verified-owner-approval-required" };
      }
      let claimed = false;
      try {
        claimed = await claimStore.claim({
          projectId: command.projectId, id: command.id, resourceKey: command.resourceKey,
        });
      } catch { /* fail closed */ }
      if (claimed !== true) return { status: "blocked", reason: "duplicate-or-conflicting-command" };
      try {
        const result = await executor(Object.freeze({ ...command }));
        return { status: "completed", id: command.id, result };
      } catch {
        return { status: "failed", id: command.id, reason: "executor-failed-reconciliation-required" };
      }
    },
  };
}
export function createREAPlan({ target, authorization, objective } = {}) {
  if (!valid(target) || !valid(objective) || !authorization ||
      authorization.allowed !== true || authorization.scope !== target) {
    return { status: "blocked", reason: "explicit-scope-authorization-required" };
  }
  return { status: "planned", target, objective, stages: [
    "inventory", "analyze", "propose", "test", "independent-review", "owner-gated-release",
  ] };
}
