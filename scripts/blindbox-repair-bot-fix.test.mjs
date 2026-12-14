import assert from "node:assert/strict";
import test from "node:test";
import { repairOutboundSource } from "./blindbox-repair-bot-fix.mjs";

const base = 'import { auditEpnUrl } from "./affiliate-policy.mjs";\n'
  + '  if (!figure) return { status: 404, target: null, reason: "figure-not-found" };\n';

test("repairs missing guard exactly once", () => {
  const result = repairOutboundSource(base);
  assert.equal(result.changed, true);
  assert.equal(result.content,
    'import { auditEpnUrl } from "./affiliate-policy.mjs";\n'
    + 'import { figureHasUnreviewedIdentity } from "./epn-figure-guard.mjs";\n'
    + '  if (!figure) return { status: 404, target: null, reason: "figure-not-found" };\n'
    + '  if (figureHasUnreviewedIdentity(figure)) return { status: 409, target: null, reason: "figure-needs-review" };\n');
  const second = repairOutboundSource(result.content);
  assert.equal(second.changed, false);
  assert.equal(second.content, result.content);
});
test("rejects unknown source layout", () =>
  assert.throws(() => repairOutboundSource("untrusted"), /Unexpected resolver layout/));
test("rejects partial edit rather than double import", () =>
  assert.throws(() => repairOutboundSource(base + "if (figureHasUnreviewedIdentity(figure)) {}"), /Partial guard/));

test("rejects duplicate or non-line-start repair anchors", () => {
  const [importAnchor, lookupAnchor] = base.trimEnd().split("\n");
  for (const source of [base + importAnchor + "\n", base + lookupAnchor + "\n", "// " + base]) {
    assert.throws(() => repairOutboundSource(source), /Unexpected resolver layout/);
  }
});
test("rejects misplaced or repeated existing guards", () => {
  const repaired = repairOutboundSource(base).content;
  const [importAnchor, importLine, lookupAnchor, gateLine] = repaired.trimEnd().split("\n");
  for (const source of [[importAnchor, importLine, gateLine, lookupAnchor].join("\n") + "\n", repaired + gateLine + "\n", [importAnchor, "// gap", importLine, lookupAnchor, gateLine].join("\n") + "\n", repaired + importLine + "\n"]) {
    assert.throws(() => repairOutboundSource(source), /Unrecognized guard variant/);
  }
});
