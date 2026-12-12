import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseEpn } from './blindbox-repair-bot.mjs';

const eligibility = 'const PLACEHOLDER_PATTERNS=[]; if (figure.needsReview !== false) return null;';
const outbound = 'export async function HEAD() { resolveReadonlyEbayOutboundTarget(); } export async function GET() {}';
const resolverBase = 'const campaign=process.env.NEXT_PUBLIC_EPN_CAMPID; return {reason:"epn-tracking-unavailable"};';

test('missing exact-figure gate is a release failure', () => {
  const report = diagnoseEpn({resolver:resolverBase,eligibility,outbound});
  assert.equal(report.failed, 1);
  assert.equal(report.checks[0].ok, false);
});
test('explicit unreviewed identity guard passes', () => {
  const resolver = resolverBase + 'if (figureHasUnreviewedIdentity(figure)) return { status: 409, target: null, reason: "figure-needs-review" };';
  assert.equal(diagnoseEpn({resolver,eligibility,outbound}).failed, 0);
});
test('unreviewed data protection cannot be silently removed', () => {
  assert.equal(diagnoseEpn({resolver:resolverBase,eligibility:'const PLACEHOLDER_PATTERNS=[];',outbound}).failed, 2);
});
test('placeholder catalog identity is surfaced without creating a click', () => {
  const report = diagnoseEpn({
    resolver:resolverBase,eligibility,outbound,
    catalog:[{path:'fixture.json',data:{figures:[{name:'ADD_REMAINING_FIGURES',needsReview:true},{name:'Verified',needsReview:false}]}}],
  });
  assert.deepEqual(report.placeholders,[{path:'fixture.json',figure:'ADD_REMAINING_FIGURES',needsReview:true}]);
});
test('missing HEAD diagnostic is a failure', () => {
  const report=diagnoseEpn({resolver:resolverBase,eligibility,outbound:'export async function GET() {}'});
  assert.equal(report.checks[2].ok, false);
});
