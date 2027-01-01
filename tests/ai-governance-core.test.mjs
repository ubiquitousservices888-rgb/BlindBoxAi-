import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCommand, createWheel, createREAPlan } from "../lib/ai-governance-core.mjs";

test("fails closed for unknown and malformed commands", () => {
  assert.equal(evaluateCommand(null).allowed, false);
  assert.equal(evaluateCommand({ id: "1", capability: "unknown" }, { allowedCapabilities: ["research"] }).allowed, false);
  assert.equal(evaluateCommand({ id: "", capability: "research" }, { allowedCapabilities: ["research"] }).allowed, false);
});
test("sensitive capability requires matching owner approval", () => {
  const command = { id: "deploy-1", capability: "production-deploy" };
  const policy = { allowedCapabilities: ["production-deploy"] };
  assert.equal(evaluateCommand(command, policy).reason, "owner-approval-required");
  assert.equal(evaluateCommand(command, { ...policy, approvals: { "deploy-1": { approved: true, capability: "publish" } } }).allowed, false);
  assert.equal(evaluateCommand(command, { ...policy, approvals: { "deploy-1": { approved: true, capability: "production-deploy" } } }).allowed, true);
});
test("wheel executes allowlisted command once", async () => {
  let count = 0;
  const wheel = createWheel({ policy: { allowedCapabilities: ["research"] }, executors: { research: async () => ++count } });
  assert.equal((await wheel.dispatch({ id: "r1", capability: "research" })).status, "completed");
  assert.equal((await wheel.dispatch({ id: "r1", capability: "research" })).reason, "duplicate-command");
  assert.equal(count, 1);
});
test("wheel blocks absent executor and does not expose thrown errors", async () => {
  const policy = { allowedCapabilities: ["research"] };
  assert.equal((await createWheel({ policy }).dispatch({ id: "x", capability: "research" })).reason, "executor-unavailable");
  const wheel = createWheel({ policy, executors: { research: () => { throw Error("secret"); } } });
  const result = await wheel.dispatch({ id: "x", capability: "research" });
  assert.deepEqual(result, { status: "failed", id: "x", reason: "executor-failed" });
});
test("REA requires explicit target-scoped authorization", () => {
  assert.equal(createREAPlan({ target: "project-a", objective: "analyze" }).status, "blocked");
  assert.equal(createREAPlan({ target: "project-a", objective: "analyze", authorization: { allowed: true, scope: "project-b" } }).status, "blocked");
  assert.equal(createREAPlan({ target: "project-a", objective: "analyze", authorization: { allowed: true, scope: "project-a" } }).status, "planned");
});
