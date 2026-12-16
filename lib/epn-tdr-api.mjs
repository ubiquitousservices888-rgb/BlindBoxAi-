import { parseEpnReportCsv } from "./epn-reporting.mjs";

// Only errors created here may supply a diagnostic category.
class ReportFailure extends Error {
  constructor(category, message) {
    super(message);
    this.category = category;
  }
}

export function epnFailureCode(error) {
  return error instanceof ReportFailure ? error.category : "UNKNOWN";
}

function responseFailure(status) {
  if (status > 200 && status < 300) return "FORMAT";
  if (status === 401) return "AUTH";
  if (status === 403) return "FORBIDDEN";
  if (status === 429) return "LIMITED";
  if (status >= 500) return "PROVIDER";
  if (status >= 400) return "REQUEST";
  return "TRANSPORT";
}

const TDR_ORIGIN = "https://api.partner.ebay.com";
const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const MAX_DATE_SPAN_DAYS = 40;
const CSV_TYPES = new Set(["text/csv", "text/plain", "application/csv", "application/octet-stream", "application/vnd.ms-excel"]);

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value ? day : null;
}

export function epnTdrDateRange(now = new Date(), daysBack = 35) {
  if (!Number.isInteger(daysBack) || daysBack < 1 || daysBack > MAX_DATE_SPAN_DAYS) {
    throw new Error("EPN date window is outside the permitted range");
  }
  const today = new Date(now);
  if (!Number.isFinite(today.getTime())) throw new Error("Invalid report date");
  const endDate = today.toISOString().slice(0, 10);
  const startDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - daysBack)).toISOString().slice(0, 10);
  return { startDate, endDate };
}

// This is EPN's published Transaction Detail Report endpoint, NOT the eBay Buy
// OAuth API. The SID is a required path identifier; never put the Auth Token\n// or SID:token credentials in URL userinfo, query parameters, or logs.
export function epnTdrUrl({ accountSid, startDate, endDate }) {
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(String(accountSid || ""))) throw new ReportFailure("CONFIG", "EPN Account SID is invalid");
  const start = validDate(startDate);
  const end = validDate(endDate);
  if (!start || !end || start > end || (end - start) / 86400000 > MAX_DATE_SPAN_DAYS) {
    throw new Error("Invalid EPN Transaction Detail Report date range");
  }
  const url = new URL(`/Mediapartners/${accountSid}/Reports/ebay_partner_transaction_detail.csv`, TDR_ORIGIN);
  url.search = new URLSearchParams({
    DATE_TYPE: "update_date",
    STATUS: "ALL",
    VERTICAL_CATEGORY: "0",
    CHECKOUT_SITE: "0",
    CAMPAIGN_EBAY: "0",
    START_DATE: startDate,
    END_DATE: endDate,
  }).toString();
  return url;
}

export async function fetchEpnTdrCsv({
  accountSid,
  authToken,
  startDate,
  endDate,
  fetchImpl = fetch,
} = {}) {
  const url = epnTdrUrl({ accountSid, startDate, endDate });
  if (!authToken || typeof authToken !== "string" || authToken.trim() !== authToken || authToken.length > 2048 || /[\r\n]/.test(authToken)) {
    throw new ReportFailure("CONFIG", "EPN reporting API credentials are unavailable");
  }
  const auth = Buffer.from(`${accountSid}:${authToken}`, "utf8").toString("base64");
  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "text/csv",
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url.toString())) {
      throw new ReportFailure(responseFailure(response.status), "EPN reporting API request was not a direct successful response");
    }
    const contentType = String(response.headers?.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
    if (!CSV_TYPES.has(contentType)) throw new ReportFailure("FORMAT", "EPN reporting API did not return CSV");
    const declared = response.headers?.get("content-length");
    if (declared != null && (!/^\d+$/.test(declared) || Number(declared) > MAX_REPORT_BYTES)) {
      throw new ReportFailure("SIZE", "EPN reporting response exceeded the limit");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ReportFailure("FORMAT", "EPN report body is unreadable");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    // Only decoding errors are format failures. Stream reads can still time out.
    function decode(chunk, stream) {
      try { return decoder.decode(chunk, { stream }); }
      catch { throw new ReportFailure("FORMAT", "EPN report CSV is not valid UTF-8"); }
    }
    let result = "";
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_REPORT_BYTES) throw new ReportFailure("SIZE", "EPN reporting response exceeded the limit");
        result += decode(value, true);
      }
      result += decode(undefined, false);
    } finally {
      try { await reader.cancel(); } catch { /* consumed or unavailable */ }
    }
    if (!result.trim() || /^\s*</.test(result)) throw new ReportFailure("FORMAT", "EPN returned an empty or non-CSV report");
    return result;
  } catch (error) {
    // Never propagate HTTP response bodies, provider URLs containing credentials,
    // or transport errors whose strings may include headers.
    if (error instanceof ReportFailure) throw error;
    throw new ReportFailure("TRANSPORT", "EPN reporting API request unavailable; no reporting evidence imported");
  }
}

// Read-only. No writes to Vercel Blob, Supabase, eBay, or an affiliate ledger.
// The owner dashboard's existing CSV importer remains a separate gated action.
export async function inspectEpnTdr({ accountSid, authToken, now = new Date(), daysBack = 35, fetchImpl = fetch } = {}) {
  const { startDate, endDate } = epnTdrDateRange(now, daysBack);
  const csv = await fetchEpnTdrCsv({ accountSid, authToken, startDate, endDate, fetchImpl });
  let report;
  try {
    report = parseEpnReportCsv(csv, { now, allowEmptyDiagnostic: true });
  } catch {
    throw new ReportFailure("VALIDATION", "EPN transaction report failed CSV validation");
  }
  if (report.reportType !== "transaction_detail") throw new ReportFailure("VALIDATION", "EPN TDR response lacks transaction identity");
  return {
    source: "epn_authenticated_tdr_api",
    startDate,
    endDate,
    retrievedAt: now.toISOString(),
    reportType: report.reportType,
    rowsParsed: report.rowsParsed,
    matchedApprovedTransactions: report.evidence.length,
    confirmedCommissionOrders: report.rowsParsed === 0 ? 0 : report.confirmedCommissionOrders,
    matchedClicks: report.networkClicks,
    matchedApprovedEarningsUSD: report.earnings,
    pendingRows: report.buckets.pending.rows,
    reversedRows: report.buckets.reversed.rows,
    unmatchedConfirmedRows: report.buckets.unmatched_confirmed.rows,
    reconciliationRequired: report.reconciliationRequired || report.buckets.reversed.rows > 0 || report.buckets.pending.rows > 0,
    persisted: false,
    verifiedProviderPayout: false,
  };
}
