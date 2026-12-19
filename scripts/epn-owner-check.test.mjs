import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("owner can launch EPN check without waiting for Supabase dashboard", () => {
  const client = read("app/owner-dashboard/epn-check/EpnLiveCheck.jsx");
  const page = read("app/owner-dashboard/epn-check/page.jsx");
  const home = read("app/owner-dashboard/page.jsx");
  const revenue = read("app/owner-dashboard/revenue/page.jsx");
  assert.match(page, /EpnLiveCheck/);
  assert.doesNotMatch(page, /RevenueSummaryClient|DashboardClient/);
  assert.match(home, /\/owner-dashboard\/epn-check/);
  assert.match(revenue, /\/owner-dashboard\/epn-check/);
  assert.match(client, /fetch\("\/api\/owner\/epn-tdr",\s*\{/);
  assert.doesNotMatch(client, /\/api\/owner\/dashboard|localStorage|sessionStorage|document\.cookie/);
});

test("provider verification uses private owner Bearer header, never URL or browser storage", () => {
  const client = read("app/owner-dashboard/epn-check/EpnLiveCheck.jsx");
  assert.match(client, /type="password"/);
  assert.match(client, /Authorization: `Bearer \$\{code\}`/);
  assert.match(client, /cache: "no-store"/);
  assert.match(client, /redirect: "error"/);
  assert.match(client, /persisted !== false/);
  assert.match(client, /verifiedProviderPayout !== false/);
  assert.match(client, /reportType !== "transaction_detail"/);
  assert.match(client, /typeof data\?\.reconciliationRequired !== "boolean"/);
  assert.match(client, /report\?\.reconciliationRequired === false/);
  assert.doesNotMatch(client, /fetch\("\/api\/owner\/epn-report"/);
  assert.doesNotMatch(client, /sendBeacon|createElement\("script"|window\.location/);
});

test("owner-facing errors distinguish auth, missing config, provider and network failures", () => {
  const client = read("app/owner-dashboard/epn-check/EpnLiveCheck.jsx");
  assert.match(client, /response\.status === 401/);
  assert.match(client, /response\.status === 503/);
  assert.match(client, /response\.status === 502/);
  assert.match(client, /Owner code rejected/);
  assert.match(client, /eBay reporting configuration is incomplete/);
  assert.match(client, /live eBay report could not be verified/);
  assert.match(client, /could not reach the server/);
  assert.match(client, /reconciliationRequired === true/);
  assert.match(client, /Withheld pending historical reconciliation/);
  assert.match(client, /new AbortController\(\)/);
  assert.match(client, /signal: controller.signal/);
  assert.match(client, /clearTimeout\(timeout\)/);
  assert.match(client, /response.json\(\)\.catch\(\(\) => null\)/);
});

test("private reporting page does not enter optional analytics pipeline", () => {
  const analytics = read("app/_components/CoreAnalytics.jsx");
  assert.match(analytics, /privateReportingPath\(pathname\)/);
  assert.match(analytics, /landingOnce\.current/);
  const consent = read("app/_components/CookieConsent.jsx");
  assert.match(consent, /path\.startsWith/);
  assert.match(consent, /owner-dashboard\/epn-check/);
  assert.match(analytics, /startsWith\("\/owner-dashboard\/epn-check"\)/);
});

test("private route keeps owner authentication separate from a provider 401 and never returns provider text", async t => {
  const { GET } = await import("../app/api/owner/epn-tdr/route.js");
  const env = { OWNER_CONTROL_CODE:"fixture-owner", EPN_ACCOUNT_SID:"testSID",
    EPN_REPORTING_ACCESS_TOKEN:"fixture-reporting", EPN_REPORTING_CURRENCY:"USD" };
  const before = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    new Response("private upstream detail", { status:401 }));
  const read = code => GET(new Request("https://example.test/api/owner/epn-tdr",
    { headers:{ Authorization:"Bearer " + code } }));
  const denied = await read("wrong");
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error:"Unauthorized" });
  assert.equal(upstream.mock.callCount(), 0);
  const result = await read(env.OWNER_CONTROL_CODE);
  assert.equal(result.status, 502);
  assert.match(result.headers.get("cache-control"), /private, no-store/);
  assert.deepEqual(await result.json(), { code:"AUTH", error:"EPN transaction report could not be independently verified" });
  assert.equal(upstream.mock.callCount(), 1);
  upstream.mock.mockImplementation(async () => new Response("EpnTransactionId,Earnings,CustomId,Status\n",
    { headers:{ "content-type":"text/csv" } }));
  const empty = await read(env.OWNER_CONTROL_CODE);
  assert.equal(empty.status, 200);
  const report = await empty.json();
  assert.equal(report.rowsParsed, 0);
  assert.equal(report.persisted, false);
  assert.equal(report.verifiedProviderPayout, false);
});
