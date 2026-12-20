#!/usr/bin/env node
// Offline behavior diagnostic. No external requests or production credentials.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function diagnoseEpn({ resolveTarget, evaluateEligibility, invalidIdentity, catalog = [] }) {
  const checks = [];
  const check = (id, run) => {
    try { checks.push({ id, ok: run() === true }); }
    catch { checks.push({ id, ok: false }); }
  };
  const series = { slug: 'diagnostic-fixture', brand: 'Fixture', name: 'Collection', figures: [
    { name: 'Reviewed Figure', needsReview: false },
    { name: 'Unreviewed Figure', needsReview: true },
    { name: 'Unmarked Figure' },
    { name: 'ADD_REMAINING_FIGURES', needsReview: false },
    { name: 'placeholder', needsReview: false },
    { name: 'example.com', needsReview: false },
    { name: '', needsReview: false },
  ] };
  const campaign = '5339000000';
  const call = (figure, kind = 'active') => {
    const url = new URL('https://blindboxai.com/api/out/ebay');
    url.search = new URLSearchParams({ series: series.slug, figure, kind, placement: 'series_table', campaign: 'qa-fixture', source: 'youtube' }).toString();
    return resolveTarget({ requestUrl: url.href, getSeriesFn: slug => slug === series.slug ? series : null });
  };
  const denied = (result, status, reason) => result.status === status && result.target === null && result.reason === reason;
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  try {
    process.env.NEXT_PUBLIC_EPN_CAMPID = campaign;
    check('epn-figure-eligibility-gate', () => series.figures.slice(1).every(f => denied(call(f.name), 409, 'figure-needs-review')));
    check('epn-reviewed-tracked-target', () => ['active', 'sold'].every(kind => {
      const result = call(series.figures[0].name, kind);
      if (result.status !== 302 || !result.customId) return false;
      const target = new URL(result.target);
      return target.origin === 'https://www.ebay.com' && target.pathname === '/sch/i.html'
        && target.searchParams.get('_nkw') === 'Fixture Collection Reviewed Figure'
        && target.searchParams.get('campid') === campaign
        && target.searchParams.get('customid') === result.customId
        && result.customId.endsWith('ceqafixturexyoutube')
        && (kind === 'sold' ? target.searchParams.get('LH_Sold') === '1' && target.searchParams.get('LH_Complete') === '1' : !target.searchParams.has('LH_Sold') && !target.searchParams.has('LH_Complete'));
    }));
    check('epn-tracking-campaign-fail-closed', () => [undefined, 'invalid', '123'].every(value => {
      if (value === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
      else process.env.NEXT_PUBLIC_EPN_CAMPID = value;
      return denied(call(series.figures[0].name), 503, 'epn-tracking-unavailable');
    }));
    check('epn-placeholder-eligibility-filter', () => {
      const figure = { name: 'Reviewed Figure', needsReview: false, resaleLow: 10, resaleHigh: 20, evidence: '2 US sales: $10 and $20.' };
      const eligible = f => evaluateEligibility({ figures: [f] }).eligible;
      return eligible(figure) === true && [
        { ...figure, needsReview: true }, { ...figure, name: 'placeholder' },
        { ...figure, name: 'example.com' }, { ...figure, name: 'ADD_FIGURE' },
        { ...figure, name: '' }, { ...figure, evidence: 'placeholder' },
      ].every(f => eligible(f) === false);
    });
  } finally {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_EPN_CAMPID;
    else process.env.NEXT_PUBLIC_EPN_CAMPID = prior;
  }
  const placeholders = catalog.flatMap(({ path, data }) =>
    (Array.isArray(data?.figures) ? data.figures : [])
      .filter(figure => invalidIdentity({ ...figure, needsReview: false }))
      .map(figure => ({ path, figure: figure?.name ?? null, needsReview: figure?.needsReview })));
  return { schema: 'blindboxai.repair-bot/v2', mode: 'offline-resolver-behavior', checks, placeholders,
    passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length,
    limitations: ['HTTP HEAD handler, deployment, provider listings and revenue are not verified by this diagnostic.'] };
}

export async function scanRoot(root) {
  const load = path => import(pathToFileURL(join(root, path)).href);
  const [{ resolveReadonlyEbayOutboundTarget }, { evaluateAffiliateEligibility }, { figureHasUnreviewedIdentity }] = await Promise.all([
    load('lib/ebay-outbound-readonly.mjs'), load('lib/market-eligibility.mjs'), load('lib/epn-figure-guard.mjs'),
  ]);
  const catalog = readdirSync(join(root, 'data/series')).filter(name => name.endsWith('.json') && !name.startsWith('_')).sort().map(name => {
    const path = 'data/series/' + name;
    return { path, data: JSON.parse(readFileSync(join(root, path), 'utf8')) };
  });
  if (!catalog.length) throw new Error('No series catalog files found');
  const report = diagnoseEpn({ resolveTarget: resolveReadonlyEbayOutboundTarget, evaluateEligibility: evaluateAffiliateEligibility, invalidIdentity: figureHasUnreviewedIdentity, catalog });
  const { browserRequestAllowed, validatePolicy } =
    await load('scripts/browser-audit-policy.mjs');
  const policy = JSON.parse(readFileSync(
    join(root, 'agents/blindbox-agent-memory.json'), 'utf8'));
  validatePolicy(policy);
  const site = policy.site;
  const cases = [
    [site + '/ask', 'GET', true],
    [site + '/ask', 'POST', false],
    [site + '/api/out/ebay', 'GET', false],
    [site + '/api/out/ebay-live', 'GET', false],
    [site + '/owner-dashboard', 'GET', false],
    ['https://fixture.invalid/', 'GET', false],
  ];
  report.browserChecks = cases.map(([url, method, expected], i) => ({
    id: 'browser-boundary-' + (i + 1),
    ok: browserRequestAllowed(url, method, policy) === expected
  }));
  report.browserFailed = report.browserChecks.filter(c => !c.ok).length;
  report.browserPassed = report.browserChecks.filter(c => c.ok).length;
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await scanRoot(resolve(process.argv[2] || '.'));
    for (const check of report.checks) console.log((check.ok ? 'PASS ' : 'FAIL ') + check.id);
    console.log('SUMMARY ' + report.passed + ' passed / ' + report.failed + ' failed; ' + report.placeholders.length + ' placeholder or malformed identities');
    console.log(report.limitations.join('\n'));
    if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n');
    if (process.env.GITHUB_STEP_SUMMARY) {
      const checkLines = checks => checks.map(c => '- ' + (c.ok ? 'PASS ' : 'FAIL ') + c.id).join('\n');
      writeFileSync(process.env.GITHUB_STEP_SUMMARY,
        '## Offline EPN behavior diagnostic\n\n' + checkLines(report.checks) +
        '\n\n## Offline browser boundary diagnostic\n\n' + checkLines(report.browserChecks) +
        '\n\n' + report.limitations.join('\n') +
        '\nBrowser boundary checks do not verify a live or fully rendered page.\n', { flag: 'a' });
    }
    for (const check of report.browserChecks ?? []) {
      console.log((check.ok ? 'PASS ' : 'FAIL ') + check.id);
    }
    console.log('BROWSER SUMMARY ' + report.browserPassed + ' passed / ' + report.browserFailed + ' failed');
    process.exitCode = (report.failed || report.browserFailed) ? 1 : 0;
  } catch (error) {
    console.error('ERROR ' + (error instanceof Error ? error.message : 'Unknown failure'));
    process.exitCode = 2;
  }
}
