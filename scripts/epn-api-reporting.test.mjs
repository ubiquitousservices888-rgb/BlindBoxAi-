import assert from "node:assert/strict";
import test from "node:test";
import { epnTdrDateRange, epnTdrUrl, fetchEpnTdrCsv, inspectEpnTdr, epnFailureCode } from "../lib/epn-tdr-api.mjs";
import { parseEpnReportCsv } from "../lib/epn-reporting.mjs";

const csv = [
  "EventDate,UpdateDate,EventName,CustomId,Earnings,EpnTransactionId,Status",
  "2026-10-11,2026-10-12,Sale,bb-rv-0123456789abcdef,2.75,tx-good,approved",
  "2026-10-11,2026-10-12,Sale,bb-rv-0123456789abcdef,4.00,tx-pending,pending",
  "2026-10-11,2026-10-13,Sale,not-ours,25.00,tx-foreign,approved",
].join("\n");

const input = {
  accountSid: "exampleSID123",
  authToken: "fake-secret-only-in-test",
  startDate: "2026-10-01",
  endDate: "2026-10-29",
};

test("EPN TDR official date range is bounded by UTC dates", () => {
  assert.deepEqual(epnTdrDateRange(new Date("2026-10-29T23:00:00Z")), { startDate: "2026-09-24", endDate: "2026-10-29" });
  assert.throws(() => epnTdrDateRange(new Date(), 41), /date window/);
  assert.throws(() => epnTdrUrl({ ...input, startDate: "2026-02-30" }), /date range/);
  assert.throws(() => epnTdrUrl({ ...input, startDate: "2026-08-01" }), /date range/);
  assert.throws(() => epnTdrUrl({ ...input, accountSid: "bad@host" }), /Account SID/);
});

test("EPN TDR fetch uses official static host, HTTP Basic header and update-date all-status filters", async () => {
  const output = await fetchEpnTdrCsv({
    ...input,
    fetchImpl: async (uri, init) => {
      const url = new URL(uri);
      assert.equal(url.origin, "https://api.partner.ebay.com");
      assert.equal(url.pathname, "/Mediapartners/exampleSID123/Reports/ebay_partner_transaction_detail.csv");
      assert.equal(url.searchParams.get("DATE_TYPE"), "update_date");
      assert.equal(url.searchParams.get("STATUS"), "ALL");
      assert.equal(url.searchParams.get("START_DATE"), input.startDate);
      assert.equal(url.searchParams.get("END_DATE"), input.endDate);
      assert.equal(url.searchParams.get("CAMPAIGN_EBAY"), "0");
      assert.equal(url.username, "");
      assert.equal(url.password, "");
      assert.doesNotMatch(uri, /fake-secret|exampleSID123:/);
      assert.equal(init.method, "GET");
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, `Basic ${Buffer.from("exampleSID123:fake-secret-only-in-test").toString("base64")}`);
      return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } });
    },
  });
  assert.equal(output, csv);
});

test("EPN official compact headings retain verified attribution and exclude pending/foreign", () => {
  const result = parseEpnReportCsv(csv);
  assert.equal(result.reportType, "transaction_detail");
  assert.equal(result.earnings, 2.75);
  assert.equal(result.evidence.length, 1);
  assert.equal(result.evidence[0].providerEvidenceId, "tx-good");
  assert.equal(result.buckets.pending.rows, 1);
  assert.equal(result.buckets.unmatched_confirmed.rows, 1);
});

test("read-only EPN API diagnostic computes qualifying totals without persisting provider evidence", async () => {
  let reads = 0;
  const summary = await inspectEpnTdr({
    accountSid: input.accountSid,
    authToken: input.authToken,
    now: new Date("2026-10-29T16:00:00Z"),
    fetchImpl: async () => { reads++; return new Response(csv, { headers: { "content-type": "text/csv" } }); },
  });
  assert.equal(reads, 1);
  assert.equal(summary.matchedApprovedTransactions, 1);
  assert.equal(summary.matchedApprovedEarningsUSD, 2.75);
  assert.equal(summary.persisted, false);
  assert.equal(summary.verifiedProviderPayout, false);
  assert.equal(summary.pendingRows, 1);
  assert.equal(summary.reconciliationRequired, true); // pending identified transactions require lifecycle review
});

test("reversal to an approved transaction blocks it rather than double counting", async () => {
  const adjusted = [
    "EventDate,UpdateDate,CustomId,Earnings,EpnTransactionId,Status",
    "2026-10-11,2026-10-11,bb-rv-0123456789abcdef,4.00,tx-a,approved",
    "2026-10-11,2026-10-12,bb-rv-0123456789abcdef,-4.00,tx-a,reversed",
  ].join("\n");
  const summary = await inspectEpnTdr({
    accountSid: input.accountSid, authToken: input.authToken,
    now: new Date("2026-10-29T16:00:00Z"),
    fetchImpl: async () => new Response(adjusted, { headers: { "content-type": "text/csv" } }),
  });
  assert.equal(summary.matchedApprovedTransactions, 0);
  assert.equal(summary.matchedApprovedEarningsUSD, 0);
  assert.equal(summary.reconciliationRequired, true);
});

test("missing credentials, HTML, HTTP errors and redirect responses never import evidence", async () => {
  await assert.rejects(fetchEpnTdrCsv({ ...input, authToken: "" }), /credentials/);
  await assert.rejects(fetchEpnTdrCsv({ ...input, fetchImpl: async () => new Response("<html>login</html>", { headers: { "content-type": "text/html" } }) }), /CSV/);
  await assert.rejects(fetchEpnTdrCsv({ ...input, fetchImpl: async () => new Response("unauthorized sensitive info", { status: 401, headers: { "content-type": "text/csv" } }) }), /not a direct successful/);
  await assert.rejects(fetchEpnTdrCsv({ ...input, fetchImpl: async () => ({ status: 200, redirected: true, headers: new Headers({ "content-type": "text/csv" }) }) }), /not a direct successful/);
});

test("large EPN API responses fail closed without exposing raw data", async () => {
  await assert.rejects(fetchEpnTdrCsv({
    ...input,
    fetchImpl: async () => new Response("private", { headers: { "content-type": "text/csv", "content-length": "6000000" } }),
  }), (error) => {
    assert.match(error.message, /exceeded the limit/);
    assert.doesNotMatch(error.message, /private/);
    return true;
  });
  await assert.rejects(fetchEpnTdrCsv({
    ...input,
    fetchImpl: async () => new Response(csv, { headers: { "content-type": "text/csv", "content-length": "oops" } }),
  }), /exceeded the limit/);
});


test("owner TDR endpoint is owner-authenticated, server-only and non-mutating", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../app/api/owner/epn-tdr/route.js", import.meta.url), "utf8");
  assert.match(route, /assertOwnerCode\(ownerCode\)/);
  assert.match(route, /EPN_REPORTING_CURRENCY/);
  assert.match(route, /Cache-Control/);
  assert.match(route, /private, no-store/);
  assert.match(route, /export async function GET/);
  assert.doesNotMatch(route, /export async function POST|recordProviderEvidence|\bput\(/);
});

test("authenticated empty transaction CSV is a zero-row diagnostic, not proof of payout", async () => {
  const summary = await inspectEpnTdr({
    accountSid: input.accountSid,
    authToken: input.authToken,
    now: new Date("2026-12-11T16:00:00Z"),
    fetchImpl: async (_url, init) => {
      assert.ok(init.headers.Authorization.startsWith("Basic "));
      return new Response("EventDate,CustomId,Earnings,EpnTransactionId,Status\n", {
        headers: { "content-type": "text/csv" },
      });
    },
  });
  assert.equal(summary.reportType, "transaction_detail");
  assert.equal(summary.rowsParsed, 0);
  assert.equal(summary.confirmedCommissionOrders, 0);
  assert.equal(summary.matchedApprovedTransactions, 0);
  assert.equal(summary.matchedApprovedEarningsUSD, 0);
  assert.equal(summary.persisted, false);
  assert.equal(summary.verifiedProviderPayout, false);
});

test("distinct order evidence stays separate from clicks, transactions and commission amounts", async () => {
  const report = async (lines, column="OrderId") => inspectEpnTdr({
    accountSid:input.accountSid, authToken:input.authToken,
    fetchImpl:async () => new Response(["CustomId,Earnings,EpnTransactionId,Status,Clicks,"+column,
      ...lines.map(row => "bb-rv-0123456789abcdef,"+row)].join("\n"),{headers:{"content-type":"text/csv"}}),
  });
  const a="2.00,tx1,approved,3,order-1", b="1.00,tx2,approved,1,order-1";
  const summary=await report([a,b,a]);
  assert.equal(summary.confirmedCommissionOrders,1);
  assert.equal(summary.matchedApprovedTransactions,2);
  assert.equal(summary.matchedClicks,4);
  assert.equal(summary.matchedApprovedEarningsUSD,3);
  assert.equal(summary.verifiedProviderPayout,false);
  assert.doesNotMatch(JSON.stringify(summary),/order-1|tx1/);
  assert.equal((await report([a,b.replace("order-1","order-2")])).confirmedCommissionOrders,2);
  assert.equal((await report([a],"ItemId")).confirmedCommissionOrders,null);
  assert.equal((await report([a,"0,tx3,approved,0,order-3"])).confirmedCommissionOrders,1);
  for (const line of ["0,tx1,approved,0,other","1,tx2,approved,1,", "1,tx1,approved,1,other", "1,tx2,pending,1,other", "1,tx2,reversed,1,other"]) {
    assert.equal((await report([a,line])).confirmedCommissionOrders,null);
  }
});

test("owner diagnostic separates provider failures and never echoes private error text", async () => {
  const { epnFailureAdvice } = await import("../lib/epn-report-failure.mjs");
  for (const [status, expected] of [[401,"AUTH"], [403,"FORBIDDEN"], [429,"LIMITED"],
    [400,"REQUEST"], [500,"PROVIDER"], [302,"TRANSPORT"], [200,"FORMAT"]]) {
    await assert.rejects(inspectEpnTdr({ ...input, fetchImpl: async () =>
      new Response("<html>private-provider-data</html>", { status, headers: { "content-type":"text/html" } }) }),
    error => {
      assert.equal(epnFailureCode(error), expected);
      const advice = epnFailureAdvice(expected);
      assert.notEqual(advice, epnFailureAdvice("UNKNOWN"));
      assert.equal(advice.includes("Reporting Auth Token"), status === 401);
      assert.doesNotMatch(error.message + JSON.stringify(error) + advice, /private-provider-data|fake-secret/);
      return true;
    });
  }
  const spoof = Object.assign(new Error("EPN reporting API private-provider-data"), { category:"AUTH" });
  assert.equal(epnFailureCode(spoof), "UNKNOWN");
  for (const code of ["private-provider-data", "__proto__", "constructor", ["AUTH"], null]) {
    assert.equal(epnFailureAdvice(code), epnFailureAdvice("UNKNOWN"));
  }
  await assert.rejects(inspectEpnTdr({ ...input, fetchImpl: async () => { throw spoof; } }),
    error => epnFailureCode(error) === "TRANSPORT" && !error.message.includes("private-provider-data"));
});

test("malformed CSV and local configuration errors never imply an eBay rejection", async () => {
  const fetchImpl = async () => new Response("unexpected,private-header", { headers: { "content-type":"text/csv" } });
  await assert.rejects(inspectEpnTdr({ ...input, fetchImpl }),
    error => epnFailureCode(error) === "VALIDATION" && !error.message.includes("private-header"));
  for (const patch of [{ accountSid:"bad@host" }, { authToken:" secret " }, { authToken:"" }]) {
    await assert.rejects(inspectEpnTdr({ ...input, ...patch, fetchImpl }), error => epnFailureCode(error) === "CONFIG");
  }
  await assert.rejects(inspectEpnTdr({ ...input, fetchImpl: async () =>
    new Response(csv, { headers: { "content-type":"text/csv", "content-length":"99999999" } }) }),
    error => epnFailureCode(error) === "SIZE");
});

test("empty or partial successes and invalid UTF-8 are format errors, not transport failures", async () => {
  const headers = { "content-type":"text/csv" };
  for (const response of [new Response(null, { status:204 }),
    new Response(csv, { status:206, headers }),
    new Response(new Uint8Array([0xff]), { headers }),
    new Response(new Uint8Array([0xe2, 0x82]), { headers })]) {
    await assert.rejects(fetchEpnTdrCsv({ ...input, fetchImpl: async () => response }),
      error => epnFailureCode(error) === "FORMAT");
  }
  const interrupted = new ReadableStream({ start(controller) { controller.error(new Error("private")); } });
  await assert.rejects(fetchEpnTdrCsv({ ...input, fetchImpl: async () => new Response(interrupted, { headers }) }),
    error => epnFailureCode(error) === "TRANSPORT" && !error.message.includes("private"));
});

const jsonLine = {
  EpnTransactionId:"private-transaction", CustomId:"bb-rv-0123456789abcdef",
  Status:"approved", Earnings:"2.75", UpdateDate:"2026-10-12", EventDate:"2026-10-11",
  ItemName:'private, "test"\nvalue', OrderId:"private-order", Currency:"USD", OrderDiscount:"1.25",
};
const page = (Records = [jsonLine]) => ({
  "@page":"1", "@numpages":"1", "@total":String(Records.length), "@start":"0",
  "@end":String(Records.length - 1), "@previouspageuri":"", "@nextpageuri":"", Records,
});
const asJson = data => new Response(JSON.stringify(data), { headers:{ "content-type":"application/json; charset=utf-8" } });
async function recoverJson(data) {
  const calls = [];
  try {
    return await inspectEpnTdr({ ...input, now:new Date("2026-10-29T00:00:00Z"), fetchImpl: async (url, init) => {
      calls.push({url, init});
      return calls.length === 1 ? new Response(null, {status:204}) : asJson(data);
    }});
  } finally {
    assert.equal(calls.length, 2);
    const [a,b] = calls;
    assert.equal(b.url, a.url.replace(".csv?", ".json?"));
    assert.equal(b.init.method, "GET");
    assert.equal(b.init.headers.Accept, "application/json");
    assert.equal(a.init.headers.Authorization, b.init.headers.Authorization);
    assert.equal(a.init.signal, b.init.signal);
    assert.equal(b.init.redirect, "error");
    assert.equal(b.init.cache, "no-store");
  }
}

test("unusable CSV recovers the same pinned TDR as JSON without exposing rows or duplicating earnings", async () => {
  const report = await recoverJson(page([jsonLine,jsonLine]));
  assert.equal(report.reportFormat, "JSON");
  assert.equal(report.matchedApprovedTransactions, 1);
  assert.equal(report.confirmedCommissionOrders, 1);
  assert.equal(report.matchedApprovedEarningsUSD, 2.75);
  assert.equal(report.verifiedProviderPayout, false);
  assert.equal(report.persisted, false);
  assert.doesNotMatch(JSON.stringify(report), /private-|0123456789abcdef/);
  const zero = await recoverJson(page([]));
  assert.equal(zero.rowsParsed, 0);
  assert.equal(zero.verifiedProviderPayout, false);
  const conflict = await recoverJson(page([jsonLine, {...jsonLine, Status:"reversed"}]));
  assert.equal(conflict.reconciliationRequired, true);
  assert.equal(conflict.matchedApprovedTransactions, 0);
});

test("partial pages, error envelopes, ambiguous rows and non-USD JSON cannot establish a report", async () => {
  for (const data of [null, {}, {Records:[]}, {...page([]), "@end":10}, {...page(), "@error":"denied"},
    {...page(), "@pagesize":"0"}, {...page(), errors:["private-error"]},
    {...page(), "@nextpageuri":"https://example.test/private"}, {...page(), "@total":2},
    {...page(), "@numpages":2}, {...page(), "@page":2}, {...page(), "@end":2},
    page([null]), page([{...jsonLine, EpnTransactionId:""}]), page([{...jsonLine, Currency:"EUR"}]),
    page([{...jsonLine, CurrencyCode:"GBP"}]), page([{...jsonLine, Earnings:3}]),
    page([jsonLine, {...jsonLine, OrderId:undefined}]), page([{...jsonLine, Status:undefined}])]) {
    await assert.rejects(recoverJson(data), error => epnFailureCode(error) === "JSON_SCHEMA" &&
      !error.message.includes("private"));
  }
});

test("no JSON retry on valid CSV, invalid ledger data, transport, permissions or rate limits", async () => {
  for (const status of [200,401,403,429,500,"invalid","network"]) {
    let count = 0;
    const run = inspectEpnTdr({ ...input, fetchImpl:async () => {
      count++;
      if (status === "network") throw new Error("private");
      return new Response(status === "invalid" ? "unexpected" : csv,
        {status:status === "invalid" ? 200 : status, headers:{"content-type":"text/csv"}});
    }});
    if (status === 200) assert.equal((await run).reportFormat, "CSV");
    else await assert.rejects(run);
    assert.equal(count, 1);
  }
});

test("workflow configuration diagnostics expose field names without values", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("./epn-tdr-diagnostic.mjs", import.meta.url));
  const credentials = { EPN_ACCOUNT_SID: "private-sid", EPN_REPORTING_ACCESS_TOKEN: "private-token" };
  for (const [env, expected] of [
    [{ EPN_REPORTING_CURRENCY: "USD" }, "EPN_ACCOUNT_SID, EPN_REPORTING_ACCESS_TOKEN"],
    [{ ...credentials, EPN_REPORTING_CURRENCY: "private-currency" }, "EPN_REPORTING_CURRENCY"],
    [{ ...credentials, EPN_ACCOUNT_SID: "private sid", EPN_REPORTING_CURRENCY: "USD" }, "credential format"],
  ]) {
    const result = spawnSync(process.execPath, [script], { env, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "EPN_TDR_CONFIG_CHECK: " + expected + "\nEPN_TDR_AUTH_READ: FAILED; category=CONFIG; no report imported\n");
  }
});
