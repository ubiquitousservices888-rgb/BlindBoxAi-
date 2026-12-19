#!/usr/bin/env node
// Deterministic, minimal EPN repair. Changes source only in a checked-out branch.
// Never deploys, publishes, accesses external providers or handles credentials.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function repairOutboundSource(original) {
  const importAnchor = 'import { auditEpnUrl } from "./affiliate-policy.mjs";\n';
  const lookupAnchor = '  if (!figure) return { status: 404, target: null, reason: "figure-not-found" };\n';
  const importLine = 'import { figureHasUnreviewedIdentity } from "./epn-figure-guard.mjs";\n';
  const gateLine = '  if (figureHasUnreviewedIdentity(figure)) return { status: 409, target: null, reason: "figure-needs-review" };\n';
  const occurrences = (needle) => original.split(needle).length - 1;
  const exactLine = (line) => original.startsWith(line) || original.includes("\n" + line);
  if ([importAnchor, lookupAnchor].some((line) => occurrences(line) !== 1 || !exactLine(line))) throw new Error("Unexpected resolver layout; require human reconciliation");
  if (original.includes("figureHasUnreviewedIdentity(") !== original.includes(importLine)) throw new Error("Partial guard found; require human reconciliation");
  if (occurrences(importLine) === 1 && occurrences(gateLine) === 1 &&
      occurrences("figureHasUnreviewedIdentity") === 2 &&
      original.includes(importAnchor + importLine) && original.includes(lookupAnchor + gateLine)) return { changed: false, content: original };
  if (original.includes("figureHasUnreviewedIdentity")) throw new Error("Unrecognized guard variant; require human reconciliation");
  return { changed: true, content: original.replace(importAnchor, importAnchor + importLine).replace(lookupAnchor, lookupAnchor + gateLine) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "--fix") throw new Error("Explicit --fix required");
  const file = fileURLToPath(new URL("../lib/ebay-outbound-readonly.mjs", import.meta.url));
  readFileSync(fileURLToPath(new URL("../lib/epn-figure-guard.mjs", import.meta.url)), "utf8");
  const original = readFileSync(file, "utf8");
  const result = repairOutboundSource(original);
  if (result.changed) writeFileSync(file, result.content);
  console.log(result.changed ? "APPLIED exact EPN guard edit" : "NO CHANGE: EPN guard already present");
}
