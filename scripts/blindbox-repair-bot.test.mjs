import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { diagnoseEpn, scanRoot } from './blindbox-repair-bot.mjs';

import { figureHasUnreviewedIdentity as invalidIdentity } from '../lib/epn-figure-guard.mjs';
import { evaluateAffiliateEligibility as evaluateEligibility } from '../lib/market-eligibility.mjs';
function resolveTarget({ requestUrl }) {
  const campaign = process.env.NEXT_PUBLIC_EPN_CAMPID;
  if (!/^\d{7,12}$/.test(campaign || '')) return { status: 503, target: null, reason: 'epn-tracking-unavailable' };
  const params = new URL(requestUrl).searchParams;
  if (params.get('figure') !== 'Reviewed Figure') return { status: 409, target: null, reason: 'figure-needs-review' };
  const customId = 'bb1sfixtureceqafixturexyoutube';
  const target = new URL('https://www.ebay.com/sch/i.html');
  target.search = new URLSearchParams({ _nkw: 'Fixture Collection Reviewed Figure', campid: campaign, customid: customId });
  if (params.get('kind') === 'sold') { target.searchParams.set('LH_Sold', '1'); target.searchParams.set('LH_Complete', '1'); }
  return { status: 302, target: target.href, customId };
}
const fixture = { resolveTarget, evaluateEligibility, invalidIdentity };

test('diagnostic fixture: correct behavior passes and restores environment', () => {
  const prior = process.env.NEXT_PUBLIC_EPN_CAMPID;
  const report = diagnoseEpn(fixture);
  assert.equal(report.failed, 0);
  assert.equal(report.passed, 4);
  assert.equal(process.env.NEXT_PUBLIC_EPN_CAMPID, prior);
  assert.match(report.limitations[0], /HEAD/);
});
test('diagnostic fixture: fail-open, broken tracking and thrown exceptions are rejected', () => {
  const report = diagnoseEpn({ ...fixture, resolveTarget: () => ({ status: 302, target: 'https://www.ebay.com' }), evaluateEligibility: () => ({ eligible: true }) });
  assert.equal(report.failed, 4);
  assert.equal(diagnoseEpn({ ...fixture, resolveTarget: () => { throw Error('fixture'); } }).failed, 3);
});
test('diagnostic fixture: placeholder inventory uses shared predicate across catalogs', () => {
  const report = diagnoseEpn({ ...fixture, catalog: [
    { path: 'a.json', data: { figures: [{ name: 'ADD_FIGURE' }, { name: 'INSERT_FIGURE' }, { name: 'REPLACE_FIGURE' }, { name: 'YOUR_FIGURE' }, { name: 'Real' }] } },
    { path: 'b.json', data: { figures: [{ name: 'placeholder' }, { name: 'example.com' }, { name: '' }] } },
  ] });
  assert.deepEqual(report.placeholders.map(f => f.figure), ['ADD_FIGURE', 'INSERT_FIGURE', 'REPLACE_FIGURE', 'YOUR_FIGURE', 'placeholder', 'example.com', '']);
});
test('actual checkout resolver and catalog satisfy behavioral diagnostic', async () => {
  const report = await scanRoot(fileURLToPath(new URL('../', import.meta.url)));
  assert.equal(report.failed, 0, JSON.stringify(report.checks));
  assert.equal(report.passed, 4);
});

test('diagnostic CLI separates browser failures from EPN counts and reports both in step summary', async () => {
  const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temp = mkdtempSync(join(tmpdir(), 'blindbox-browser-diagnostic-'));
  try {
    for (const dir of ['lib', 'data', 'agents']) symlinkSync(join(root, dir), join(temp, dir), 'dir');
    mkdirSync(join(temp, 'scripts'));
    const policyModule = new URL('./browser-audit-policy.mjs', import.meta.url).href;
    const fixturePolicy = join(temp, 'scripts/browser-audit-policy.mjs');
    const summary = join(temp, 'summary.md');
    const resultFile = join(temp, 'result.json');
    for (const broken of [false, true]) {
      writeFileSync(fixturePolicy, broken
        ? 'export { validatePolicy } from ' + JSON.stringify(policyModule) + '; export function browserRequestAllowed() { return false; }'
        : 'export * from ' + JSON.stringify(policyModule) + ';');
      writeFileSync(summary, '');
      const result = spawnSync(process.execPath, [join(root, 'scripts/blindbox-repair-bot.mjs'), temp, resultFile],
        { cwd: root, encoding: 'utf8', timeout: 15000, env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary } });
      assert.equal(result.status, broken ? 1 : 0, result.stderr);
      const report = JSON.parse(readFileSync(resultFile, 'utf8'));
      assert.equal(report.passed, 4);
      assert.equal(report.failed, 0);
      assert.equal(report.browserPassed, broken ? 5 : 6);
      assert.equal(report.browserFailed, broken ? 1 : 0);
      const markdown = readFileSync(summary, 'utf8');
      assert.match(markdown, /## Offline EPN behavior diagnostic/);
      assert.match(markdown, /## Offline browser boundary diagnostic/);
      assert.match(markdown, new RegExp('- ' + (broken ? 'FAIL' : 'PASS') + ' browser-boundary-1'));
      assert.match(result.stdout, new RegExp('BROWSER SUMMARY ' + (broken ? '5 passed / 1 failed' : '6 passed / 0 failed')));
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
