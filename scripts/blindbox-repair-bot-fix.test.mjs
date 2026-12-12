import assert from "node:assert/strict";
import test from "node:test";
import { repairOutboundSource } from "./blindbox-repair-bot-fix.mjs";

const base = 'import { auditEpnUrl } from "./affiliate-policy.mjs";\n'
  + '  if (!figure) return { status: 404, target: null, reason: "figure-not-found" };\n';

test("repairs missing guard exactly once", () => {
  const result = repairOutboundSource(base);
  assert.equal(result.changed, true);
  const second = repairOutboundSource(result.content);
  assert.equal(second.changed, false);
  assert.equal(second.content, result.content);
});
test("rejects unknown source layout", () =>
  assert.throws(() => repairOutboundSource("untrusted"), /Unexpected resolver layout/));
test("rejects partial edit rather than double import", () =>
  assert.throws(() => repairOutboundSource(base + "if (figureHasUnreviewedIdentity(figure)) {}"), /Partial guard/));
