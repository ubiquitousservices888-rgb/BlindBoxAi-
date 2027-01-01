/**
 * Reusable, dependency-free AI Family / Wheel / REA governance core.
 * No network, credentials, billing, publication, or process execution.
 * Consumers supply vetted executors; this module only decides what may run.
 */
export const GOVERNANCE_VERSION = "0.1.0";
export const SENSITIVE_CAPABILITIES = Object.freeze([
  "spend", "publish", "send", "billing", "secrets", "production-deploy",
]);
export function evaluateCommand(command, policy = {}) {
  if (!command || typeof command !== "object" || Array.isArray(command)) {
    return { allowed: false, reason: "invalid-command" };
  }
  const id = typeof command.id === "string" ? command.id.trim() : "";
  const capability = typeof command.capability === "string" ? command.capability.trim() : "";
  if (!id || !capability || id.length > 128 || capability.length > 128) {
    return { allowed: false, reason: "invalid-command" };
  }
  const allowedCapabilities = Array.isArray(policy.allowedCapabilities) ? policy.allowedCapabilities : [];
  if (!allowedCapabilities.includes(capability)) {
    return { allowed: false, reason: "capability-not-allowed" };
  }
  if (SENSITIVE_CAPABILITIES.includes(capability)) {
    const approvals = policy.approvals && typeof policy.approvals === "object" ? policy.approvals : {};
    const approval = approvals[id];
    if (!approval || approval.capability !== capability || approval.approved !== true) {
      return { allowed: false, reason: "owner-approval-required" };
    }
  }
  return { allowed: true, reason: "policy-allowed" };
}
export function createWheel({ policy, executors } = {}) {
  const seen = new Set();
  return {
    async dispatch(command) {
      const decision = evaluateCommand(command, policy);
      if (!decision.allowed) return { status: "blocked", ...decision };
      if (seen.has(command.id)) return { status: "blocked", reason: "duplicate-command" };
      const executor = executors?.[command.capability];
      if (typeof executor !== "function") return { status: "blocked", reason: "executor-unavailable" };
      seen.add(command.id);
      try {
        const result = await executor(Object.freeze({ ...command }));
        return { status: "completed", id: command.id, result };
      } catch {
        return { status: "failed", id: command.id, reason: "executor-failed" };
      }
    },
  };
}
/** REA produces analysis plans, never executes reverse engineering or code. */
export function createREAPlan({ target, authorization, objective } = {}) {
  if (!authorization || authorization.scope !== target || authorization.allowed !== true ||
      typeof target !== "string" || !target.trim() || typeof objective !== "string" || !objective.trim()) {
    return { status: "blocked", reason: "explicit-scope-authorization-required" };
  }
  return { status: "planned", target, objective, stages: [
    "inventory", "analyze", "propose", "test", "independent-review", "owner-gated-release",
  ] };
}
