#!/usr/bin/env node
// Deterministic, minimal EPN repair. Changes source only in a checked-out branch.
// Never deploys, publishes, accesses external providers or handles credentials.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export function repairOutboundSource(original) {
  const importAnchor = 'import { auditEpnUrl } from "./affiliate-policy.mjs";\n';
  const lookupAnchor = '  if (!figure) return { status: 404, target: null, reason: "figure-not-found" };\n';
  const importLine = 'import { figureHasUnreviewedIdentity } from "./epn-figure-guard.mjs";\n';
  const gateLine = '  if (figureHasUnreviewedIdentity(figure)) return { status: 409, target: null, reason: "figure-needs-review" };\n';
  if (!original.includes(importAnchor) || !original.includes(lookupAnchor)) throw new Error("Unexpected resolver layout; require human reconciliation");
  if (original.includes("figureHasUnreviewedIdentity(") !== original.includes(importLine)) throw new Error("Partial guard found; require human reconciliation");
  if (original.includes(gateLine) && original.includes(importLine)) return { changed: false, content: original };
  if (original.includes("figureHasUnreviewedIdentity")) throw new Error("Unrecognized guard variant; require human reconciliation");
  return { changed: true, content: original.replace(importAnchor, importAnchor + importLine).replace(lookupAnchor, lookupAnchor + gateLine) };
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  if (process.argv[2] !== "--fix") throw new Error("Explicit --fix required");
  const file = resolve("lib/ebay-outbound-readonly.mjs");
  const original = readFileSync(file, "utf8");
  const result = repairOutboundSource(original);
  if (result.changed) writeFileSync(file, result.content);
  console.log(result.changed ? "APPLIED exact EPN guard edit" : "NO CHANGE: EPN guard already present");
}
