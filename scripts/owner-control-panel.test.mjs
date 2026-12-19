import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const dashboard = read("../app/owner-dashboard/DashboardClient.jsx");
const panel = read("../app/owner-dashboard/ControlPanel.jsx");
const actionsRoute = read("../app/api/owner/actions-status/route.js");
const clicksRoute = read("../app/api/owner/live-clicks/route.js");
const blueDispatchRoute = read("../app/api/owner/blue-live-verify/route.js");
const githubOwner = read("../lib/github-owner.mjs");
const telemetryMigration = read("../supabase/migrations/20261001225257_restore_owner_telemetry_click_quality.sql");

test("owner dashboard mounts one animated control room", () => {
  assert.match(dashboard, /import ControlPanel from "\.\/ControlPanel"/);
  assert.match(dashboard, /<ControlPanel activeCode=\{activeCode\} \/>/);
  assert.match(panel, /BlindBoxAI Live Control Room/);
  assert.match(panel, /@keyframes sweep/);
  assert.match(panel, /prefers-reduced-motion/);
  assert.match(panel, /POLL_MS = 10_000/);
});

test("control room shows truthful live eBay and Amazon click telemetry", () => {
  assert.match(panel, /eBay EPN clicks/);
  assert.match(panel, /Amazon clicks/);
  assert.match(panel, /\/api\/owner\/live-clicks/);
  assert.match(clicksRoute, /assertOwnerCode/);
  assert.match(clicksRoute, /lookbackDays: 1/);
  assert.match(clicksRoute, /recentLimit: 30/);
  assert.match(clicksRoute, /byProvider\.ebay_epn/);
  assert.match(clicksRoute, /byProvider\.ebay_epn_live/);
  assert.match(clicksRoute, /byProvider\.amazon_associates/);
  assert.match(panel, /provider === "ebay_epn" \|\| provider === "ebay_epn_live"/);
  assert.match(clicksRoute, /qualifiedHuman/);
  assert.match(clicksRoute, /qualifiedAffiliateClicks/);
  assert.doesNotMatch(clicksRoute, /clientClass|qualityReason/);
});

test("action feed is owner-only and reads server-side GitHub status", () => {
  assert.match(panel, /\/api\/owner\/actions-status/);
  assert.match(actionsRoute, /assertOwnerCode/);
  assert.match(actionsRoute, /GITHUB_OWNER_APPROVAL_TOKEN/);
  assert.doesNotMatch(actionsRoute, /NEXT_PUBLIC_/);
  assert.match(actionsRoute, /BlindBoxAI release gate/);
  assert.match(actionsRoute, /Build BlindBoxAI Live Wallpaper/);
  assert.match(actionsRoute, /Owner Blue live verify once/);
  assert.match(actionsRoute, /latestWorkflowRun/);
  assert.match(actionsRoute, /actions\/workflows\/\$\{file\}\/runs/);
  assert.match(actionsRoute, /per_page", "10"/);
  assert.match(actionsRoute, /CACHE_TTL_MS = 60_000/);
  assert.match(actionsRoute, /controlRunsInFlight/);
  assert.match(actionsRoute, /"waiting", "requested"/);
  assert.match(actionsRoute, /run\?\.event === workflow\.event/);
});

test("control room cannot dispatch the retired owner diagnostic", () => {
  assert.doesNotMatch(panel, /runBlueVerify|blue-live-verify/);
  assert.match(panel, /loadInFlight\.current/);
  assert.match(blueDispatchRoute, /status: 410/);
  assert.doesNotMatch(blueDispatchRoute, /fetch\(|dispatches/);
});

test("GitHub owner routes share one security helper", () => {
  assert.match(actionsRoute, /github-owner\.mjs/);
  assert.match(githubOwner, /OWNER_PRIVATE_HEADERS/);
  assert.match(githubOwner, /ownerUnauthorized/);
  assert.match(githubOwner, /githubOwnerHeaders/);
  assert.doesNotMatch(actionsRoute, /function githubHeaders|function unauthorized/);
  assert.doesNotMatch(blueDispatchRoute, /function githubHeaders|function unauthorized/);
});

test("telemetry migration restores quality-gated affiliate click semantics", () => {
  assert.match(telemetryMigration, /'qualifiedAffiliateClicks'/);
  assert.match(telemetryMigration, /client_class = 'human_candidate'/);
  assert.match(telemetryMigration, /'rawAffiliateClicks'/);
  assert.match(telemetryMigration, /'excludedAutomatedClicks'/);
  assert.match(telemetryMigration, /revoke execute on function public\.owner_telemetry_snapshot/);
  assert.match(telemetryMigration, /grant execute on function public\.owner_telemetry_snapshot[\s\S]*to service_role/);
});
