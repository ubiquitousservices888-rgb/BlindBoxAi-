#!/usr/bin/env node
// BlindBoxAI Repair Bot v1: fail-closed EPN diagnostics for write-capable repair branch.
// It never calls affiliate redirects, changes production, or accesses credentials.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function diagnoseEpn({ resolver, eligibility, outbound, catalog = [] }) {
  const checks = [
    {
      id: 'epn-figure-eligibility-gate',
      ok: /figureHasUnreviewedIdentity/.test(resolver)
        && /if \(figureHasUnreviewedIdentity\(figure\)\) return \{ status: 409, target: null, reason: "figure-needs-review" \}/.test(resolver),
      detail: 'Outbound resolver must reject explicit unreviewed/placeholder identities before constructing an affiliate target. Full market-evidence review remains a separate gate.',
    },
    {
      id: 'epn-tracking-campaign-fail-closed',
      ok: /NEXT_PUBLIC_EPN_CAMPID/.test(resolver) && /epn-tracking-unavailable/.test(resolver),
      detail: 'Missing or malformed EPN tracking campaign must fail closed.',
    },
    {
      id: 'epn-head-read-only-check',
      ok: /export async function HEAD/.test(outbound) && /resolveReadonlyEbayOutboundTarget/.test(outbound)
        && /export async function GET/.test(outbound),
      detail: 'HEAD must be an independent diagnostic path; manual review is still required.',
    },
    {
      id: 'epn-placeholder-eligibility-filter',
      ok: /PLACEHOLDER_PATTERNS/.test(eligibility) && /needsReview\s*!==\s*false/.test(eligibility),
      detail: 'Placeholder and unreviewed figure evidence must be rejected.',
    },
  ];
  const placeholders = catalog.flatMap(({ path, data }) =>
    (Array.isArray(data?.figures) ? data.figures : [])
      .filter((figure) => /\b(?:ADD|INSERT|REPLACE|YOUR)_[A-Z0-9_]+\b/i.test(String(figure?.name ?? '')))
      .map((figure) => ({ path, figure: figure.name, needsReview: figure.needsReview }))
  );
  return {
    schema: 'blindboxai.repair-bot/v1', mode: 'repair-with-diagnostics', checks, placeholders,
    passed: checks.filter((check) => check.ok).length,
    failed: checks.filter((check) => !check.ok).length,
  };
}

export function scanRoot(root) {
  const files = [
    'lib/ebay-outbound-readonly.mjs',
    'lib/market-eligibility.mjs',
    'app/api/out/ebay/route.js',
  ];
  for (const file of files) {
    if (!existsSync(join(root, file))) throw new Error('Required source missing: ' + file);
  }
  const catalogFile = 'data/series/hirono-city-of-mercy.json';
  let catalog = [];
  if (existsSync(join(root, catalogFile))) {
    catalog = [{ path: catalogFile, data: JSON.parse(readFileSync(join(root, catalogFile), 'utf8')) }];
  }
  return diagnoseEpn({
    resolver: readFileSync(join(root, files[0]), 'utf8'),
    eligibility: readFileSync(join(root, files[1]), 'utf8'),
    outbound: readFileSync(join(root, files[2]), 'utf8'),
    catalog,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const root = resolve(process.argv[2] || '.');
  const reportPath = process.argv[3];
  try {
    const report = scanRoot(root);
    for (const check of report.checks) {
      console.log((check.ok ? 'PASS ' : 'FAIL ') + check.id + ': ' + check.detail);
    }
    console.log('SUMMARY ' + report.passed + ' passed / ' + report.failed
      + ' failed; ' + report.placeholders.length + ' placeholder names identified');
    if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    if (process.env.GITHUB_STEP_SUMMARY) {
      writeFileSync(process.env.GITHUB_STEP_SUMMARY,
        '## BlindBoxAI Repair Bot (code repair + offline checks)\n\n'
        + report.checks.map((check) => '- ' + (check.ok ? 'PASS ' : 'FAIL ') + check.id).join('\n')
        + '\n\n' + report.failed + ' failing check(s). No production changes or affiliate clicks.\n',
        { flag: 'a' });
    }
    process.exitCode = report.failed ? 1 : 0;
  } catch (error) {
    console.error('ERROR ' + (error instanceof Error ? error.message : 'Unknown failure'));
    process.exitCode = 2;
  }
}
