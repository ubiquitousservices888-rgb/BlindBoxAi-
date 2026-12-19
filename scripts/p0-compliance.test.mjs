import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { priceSpan, seriesPriceVerification } from "../lib/data.js";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("public Mr Know It All route cannot invoke an LLM or require an OpenAI key", () => {
  const route = read("app/api/mr-know-it-all/route.js");
  assert.doesNotMatch(route, /askMrKnowItAll|OPENAI_API_KEY|@openai\/agents|webSearchTool|\brun\(/);
  assert.match(route, /buildDeterministicCompResponse/);
});

test("video rendering cannot bypass owner-gated Buffer publishing", () => {
  const workflow = read(".github/workflows/autonomous-video.yml");
  assert.doesNotMatch(workflow, /\bschedule\s*:/);
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /CREATOMATE_API_KEY/);
  assert.match(workflow, /BUFFER_API_TOKEN/);
  assert.match(workflow, /ALLOW_MANUAL_VIDEO_RENDER:\s*"true"/);
  assert.match(workflow, /publish_after_approval:/);
  assert.match(workflow, /publish-after-approval:\s*\n\s*if: \$\{\{ false \}\}/);
  assert.match(workflow, /node scripts\/publish-approved-review-queue\.mjs/);
  assert.match(workflow, /youtube_audience:/);
  assert.match(workflow, /default: unreviewed/);
  assert.match(workflow, /YOUTUBE_AUDIENCE: \$\{\{ inputs\.youtube_audience \}\}/);
  assert.doesNotMatch(workflow, /YOUTUBE_AUDIENCE:\s*not_made_for_kids/);
  assert.doesNotMatch(workflow, /npm run video:publish/);
  assert.match(workflow, /environment:\s*\n\s*name:\s*social-production/);
  assert.match(workflow, /READY_FOR_REVIEW/);
  assert.match(workflow, /Reviewed video URL changed before publication/);
  assert.doesNotMatch(workflow, /ZAPIER_VIDEO_WEBHOOK_URL/);
});

test("scheduled Mr Know It All AI research is paused", () => {
  const workflow = read(".github/workflows/mr-know-it-all-research.yml");
  assert.doesNotMatch(workflow, /\bschedule\s*:/);
  assert.doesNotMatch(workflow, /OPENAI_API_KEY|npm run mr:research/);
  assert.match(workflow, /deterministic-comp-lookup\.test\.mjs/);
});

test("required analytics events are explicitly instrumented", () => {
  const sources = [
    read("app/_components/CoreAnalytics.jsx"),
    read("app/ask/page.jsx"),
    read("app/pro/waitlist.jsx"),
    read("app/api/out/ebay/route.js"),
  ].join("\n");
  for (const event of [
    "outbound_affiliate_click",
    "page_view",
    "waitlist_signup",
    "landing_session_source",
    "agent_question",
  ]) {
    assert.match(sources, new RegExp(event));
  }
});

test("public lookup keeps historical-data and no-hallucination language", () => {
  const lookup = read("lib/deterministic-comp-lookup.mjs");
  assert.match(lookup, /No verified sale found/);
  assert.match(lookup, /Not financial or investment advice/);
  assert.match(lookup, /No generative AI or external model is called/);
});

test("public price summaries exclude unreviewed observations", () => {
  const series = {
    figures: [
      { name: "Reviewed", rarity: "common", resaleLow: 20, resaleHigh: 30, needsReview: false, evidence: "Two reviewed US sold transactions." },
      { name: "Outlier", rarity: "common", resaleLow: 1399, resaleHigh: 1399, needsReview: true, evidence: "Single unconfirmed observation." },
    ],
  };
  assert.deepEqual(priceSpan(series), { low: 20, high: 30 });
  assert.deepEqual(seriesPriceVerification(series), { verifiedCount: 1, needsResearchCount: 1 });
});

test("series page requires explicit data-quality verification for retail and odds", () => {
  const page = read("app/series/[slug]/page.jsx");
  assert.match(page, /retailUSD\?\.status === "verified"/);
  assert.match(page, /pullOdds\?\.status === "verified"/);
  assert.match(page, /needs research/);
  assert.match(page, /Evidence note/);
});


test("confirmed waitlist signup is first-party and keeps email out of analytics", () => {
  const waitlist = read("app/pro/waitlist.jsx");
  const waitlistRoute = read("app/api/waitlist/route.js");
  assert.match(waitlist, /fetch\("\/api\/waitlist"/);
  assert.match(waitlistRoute, /"waitlist_signup"/);
  assert.match(waitlistRoute, /SUPABASE_SERVICE_ROLE_KEY/);
  const eventBuilder = waitlistRoute.match(/function eventFrom[\s\S]*?\n\}/);
  assert.ok(eventBuilder);
  assert.doesNotMatch(eventBuilder[0], /email/);
});


test("click quality gate stores no raw fingerprint material", () => {
  const classifier = read("lib/click-quality.mjs");
  const edge = read("supabase/functions/distribution-telemetry/index.ts");
  const migration = read("supabase/migrations/20260922211000_click_quality_gate.sql");
  const recordClickStart = edge.indexOf("async function recordClick");
  const recordClickEnd = edge.indexOf("async function recordEvent", recordClickStart);
  const recordClickBlock = edge.slice(recordClickStart, recordClickEnd);
  assert.match(classifier, /clientClass: "unclassified"/);
  assert.match(recordClickBlock, /client_class/);
  assert.match(recordClickBlock, /quality_reason/);
  assert.match(migration, /legacy_unclassified/);
  assert.doesNotMatch(recordClickBlock, /\b(?:user_agent|ip_address|fingerprint)\s*:/i);
  assert.doesNotMatch(migration, /add\s+column[^\n]*(?:user_agent|ip_address|fingerprint)/i);
});


test("waitlist route keeps PII out of failure telemetry and logs", () => {
  const route = read("app/api/waitlist/route.js");
  assert.doesNotMatch(route, /reason\s*:\s*(?:email|body\?\.email|row\.?email)/);
  assert.doesNotMatch(route, /reason\s*:\s*`[^`]*\$\{[^}]*email/i);
  for (const line of route.split("\n").filter((value) => /console\.(?:log|info|warn|error)/.test(value))) {
    assert.doesNotMatch(line, /\b(?:email|body|row)\b/i);
  }
});

test("service-role credentials never appear in client components", () => {
  const appRoot = new URL("../app/", import.meta.url);
  for (const relative of fs.readdirSync(appRoot, { recursive: true })) {
    if (!/\.(?:js|jsx|mjs|ts|tsx)$/.test(relative)) continue;
    const source = fs.readFileSync(new URL(relative, appRoot), "utf8");
    if (!/^\s*["']use client["'];/m.test(source)) continue;
    assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY/);
  }
});
