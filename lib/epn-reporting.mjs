import { normalizeBlindBoxEpnCustomId } from "./campaign-attribution.mjs";

const TOTAL_EARNINGS_HEADERS = ["earnings", "total earnings", "commission", "commissions", "partner earnings", "estimated earnings"];
const ACTION_EARNINGS_HEADERS = ["action earnings"];
const CLICK_EARNINGS_HEADERS = ["click earnings"];
const MONEY_HEADERS = [...TOTAL_EARNINGS_HEADERS, ...ACTION_EARNINGS_HEADERS, ...CLICK_EARNINGS_HEADERS];
const CLICK_HEADERS = ["clicks", "click count", "network clicks"];
const ORDER_HEADERS = ["transactions", "transaction count", "orders", "sales count", "quantity", "qty"];
const STATUS_HEADERS = ["status", "transaction status"];
const ID_HEADERS = ["partner network transaction id", "transaction id", "ebay checkout transaction id", "ebaycheckouttransactionid", "epntransactionid"];
const DATE_HEADERS = ["date", "event date", "update date", "eventdate", "updatedate", "transaction date", "day"];
const CUSTOM_ID_HEADERS = ["custom id", "customid"];

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+/g, " ");
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let state = "start";
  const malformed = () => { throw new Error("EPN report CSV has a malformed quoted field"); };
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  const finishField = () => {
    row.push(field);
    field = "";
    state = "start";
  };
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (state === "quoted") {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; }
        else state = "closed";
      } else field += ch;
      continue;
    }
    if (ch === ",") {
      finishField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i += 1;
      finishField();
      if (row.some((value) => String(value).trim())) rows.push(row);
      row = [];
    } else if (state === "closed") {
      malformed();
    } else if (ch === '"') {
      if (state !== "start") malformed();
      state = "quoted";
    } else {
      field += ch;
      state = "unquoted";
    }
  }
  if (state === "quoted") malformed();
  finishField();
  if (row.some((value) => String(value).trim())) rows.push(row);
  return rows;
}

function aliasMatch(header, alias) {
  return header === alias || header.startsWith(`${alias} `) || header.startsWith(`${alias} -`);
}

function columnIndex(headers, aliases) {
  for (let index = 0; index < headers.length; index += 1) {
    if (aliases.some((alias) => aliasMatch(headers[index], alias))) return index;
  }
  return -1;
}

function findHeaderRow(rows) {
  for (let i = 0; i < rows.length; i += 1) {
    const headers = rows[i].map(normalizeHeader);
    if (columnIndex(headers, MONEY_HEADERS) < 0) continue;
    // Report titles can mention "Action Earnings"; accept only real tabular headers.
    const structuralHeaders = [CLICK_HEADERS, ORDER_HEADERS, STATUS_HEADERS, ID_HEADERS, DATE_HEADERS, CUSTOM_ID_HEADERS];
    if (structuralHeaders.some((aliases) => columnIndex(headers, aliases) >= 0)) return i;
  }
  return -1;
}

function numberValue(value) {
  let raw = String(value ?? "").trim();
  const accounting = raw.startsWith("(") && raw.endsWith(")");
  if (accounting) raw = raw.slice(1, -1).trim();
  // Validate currency placement and US grouping before removing separators.
  const match = /^(-)?(?:(USD)\s+|(\$)\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+(USD))?$/i.exec(raw);
  if (!match || (accounting && match[1]) || ((match[2] || match[3]) && match[5])) return null;
  const parsed = Number(match[4].replace(/,/g, ""));
  if (!Number.isFinite(parsed)) return null;
  return accounting || match[1] ? -parsed : parsed;
}

// Counts are not currency. Preserve blank-cell and signed adjustment semantics.
function countValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.0+)?$/.test(raw)) return null;
  const parsed = Number(raw.replace(/,/g, ""));
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function dateValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

export function parseEpnReportCsv(csvText, { now = new Date(), allowEmptyDiagnostic = false } = {}) {
  const rows = parseCsvRows(csvText);
  if (!rows.length) throw new Error("EPN report CSV must contain a header row");

  const headerRowIndex = findHeaderRow(rows);
  if (headerRowIndex < 0) throw new Error("EPN report must include an Earnings or Commission column");

  const headers = rows[headerRowIndex].map(normalizeHeader);
  const earningsIndex = columnIndex(headers, TOTAL_EARNINGS_HEADERS);
  const actionEarningsIndex = columnIndex(headers, ACTION_EARNINGS_HEADERS);
  const clickEarningsIndex = columnIndex(headers, CLICK_EARNINGS_HEADERS);
  const clicksIndex = columnIndex(headers, CLICK_HEADERS);
  const ordersIndex = columnIndex(headers, ORDER_HEADERS);
  const statusIndex = columnIndex(headers, STATUS_HEADERS);
  const idIndex = columnIndex(headers, ID_HEADERS);
  // Commission lines and EPN transaction IDs are not unique customer orders.
  const orderColumns = headers.flatMap((name,i) => ["order id","orderid"].includes(name) ? [i] : []);
  const orderByTransaction = new Map();
  let completeOrderEvidence = orderColumns.length === 1;
  const dateIndex = columnIndex(headers, DATE_HEADERS);
  const customIdIndex = columnIndex(headers, CUSTOM_ID_HEADERS);
  const currencyIndex = columnIndex(headers, ["currency", "currency code"]);
  for (const index of [earningsIndex, actionEarningsIndex, clickEarningsIndex]) {
    const currency = index >= 0 ? String(rows[headerRowIndex][index]).match(/\(([A-Z]{3})\)/i)?.[1] : null;
    if (currency && currency.toUpperCase() !== "USD") throw new Error("Only USD commission reports are supported");
  }
  const reportType = idIndex >= 0 ? "transaction_detail" : "summary_only";
  const warnings = idIndex < 0 ? ["No transaction IDs present — export Transaction Detail report for revenue verification."] : [];

  // Identical exported lines cannot create additional revenue. Distinct item
  // lines on the same transaction still aggregate below.
  const seenRows = new Set();
  const dataRows = rows.slice(headerRowIndex + 1);
  // Only remove a narrowly recognized standalone trailing export timestamp.
  // Unknown or data-shaped rows still go through financial validation.
  while (dataRows.length && dataRows.at(-1).slice(1).every(value => !String(value).trim()) &&
    /^Report generated at (?:[01]\d|2[0-3]):[0-5]\d UTC$/i.test(String(dataRows.at(-1)[0]).trim())) {
    dataRows.pop();
  }
  const reportRows = dataRows.filter((row) => {
    if (["total", "grand total", "totals"].includes(normalizeHeader(row[0]))) return false;
    const fingerprint = JSON.stringify(row.map((value) => String(value).trim()));
    if (seenRows.has(fingerprint)) return false;
    seenRows.add(fingerprint);
    return true;
  });
  if (!reportRows.length && idIndex < 0) throw new Error("Header-only EPN report must include transaction IDs");
  if (!reportRows.length && allowEmptyDiagnostic !== true) throw new Error("EPN import requires transaction data rows");
  // Track all report identities, not just revenue-eligible ones. A column
  // heading alone does not establish that any transaction identity was present.
  const providerTransactionIds = new Set();
  let detailRowsWithoutTransactionId = 0;
  if (idIndex >= 0) {
    for (const row of reportRows) {
      const id = String(row[idIndex] ?? "").trim();
      if (!id) detailRowsWithoutTransactionId += 1;
      else providerTransactionIds.add(id);
    }
  }
  // A transaction with conflicting attribution, adjustments, or lifecycle
  // states needs reconciliation. Do not import only its profitable lines.
  const invalidCounts = (row) => [clicksIndex, ordersIndex].some((index) => index >= 0 && countValue(row[index]) === null);
  const identities = new Map();
  for (const row of reportRows) {
    const id = idIndex >= 0 ? String(row[idIndex] ?? "").trim() : "";
    if (!id) continue;
    const customId = customIdIndex >= 0 ? String(row[customIdIndex] ?? "").trim().toLowerCase() : "";
    const entry = identities.get(id) || { customIds: new Set(), relevant: false, blocked: false };
    entry.customIds.add(customId);
    entry.relevant ||= Boolean(normalizeBlindBoxEpnCustomId(customId));
    const status = statusIndex >= 0 ? normalizeHeader(row[statusIndex]) : "";
    entry.blocked ||= invalidCounts(row) || !["approved", "confirmed"].includes(status) ||
      (currencyIndex >= 0 && String(row[currencyIndex] ?? "").trim().toUpperCase() !== "USD") ||
      [earningsIndex, actionEarningsIndex, clickEarningsIndex].some((index) => index >= 0 &&
        String(row[index] ?? "").trim() !== "" && (numberValue(row[index]) === null || numberValue(row[index]) < 0));
    identities.set(id, entry);
  }
  const blockedTransactions = new Set([...identities].filter(([, entry]) =>
    entry.relevant && (entry.blocked || entry.customIds.size !== 1)).map(([id]) => id));
  if (blockedTransactions.size) warnings.push("Transaction adjustments or conflicting attribution require reconciliation; affected transactions are excluded. Historical conversion evidence is not reconciled by this import.");

  let earnings = 0;
  let revenueRowClicks = 0;
  let matchedClicks = 0;
  let orders = 0;
  let acceptedRows = 0;
  const buckets = {
    matched: { rows: 0, clicks: 0, transactions: 0, networkReportedCommissions: 0 },
    unmatched_confirmed: { rows: 0, clicks: 0, transactions: 0, networkReportedCommissions: 0 },
    pending: { rows: 0, clicks: 0, transactions: 0, networkReportedCommissions: 0 },
    reversed: { rows: 0, clicks: 0, transactions: 0, networkReportedCommissions: 0 },
  };
  const bucketIds = Object.fromEntries(Object.keys(buckets).map((key) => [key, new Set()]));
  let rowsParsed = 0;
  let invalidFinancialRows = 0;
  let invalidMetricRows = 0;
  const matchedIds = new Set();
  const uniqueTransactions = new Set();
  const transactionEvidence = new Map();
  const daily = new Map();

  for (const row of reportRows) {
    rowsParsed += 1;
    if (invalidCounts(row)) {
      invalidMetricRows += 1;
      invalidFinancialRows += 1;
      continue;
    }
    if (currencyIndex >= 0 && String(row[currencyIndex] ?? "").trim().toUpperCase() !== "USD") {
      invalidFinancialRows += 1;
      continue;
    }
    const status = statusIndex >= 0 ? normalizeHeader(row[statusIndex]) : "";
    const customId = customIdIndex >= 0 ? String(row[customIdIndex] ?? "").trim().toLowerCase() : "";
    const allowedCustomId = normalizeBlindBoxEpnCustomId(customId);
    // Status-less reports are not confirmed commissions.
    const confirmed = status === "approved" || status === "confirmed";
    const bucket = confirmed
      ? allowedCustomId ? "matched" : "unmatched_confirmed"
      : /^(reversed|reversal|refunded|cancelled|canceled|declined)$/.test(status) ? "reversed" : "pending";

    const reportedTotal = earningsIndex >= 0 ? numberValue(row[earningsIndex]) : null;
    const actionEarnings = actionEarningsIndex >= 0 ? numberValue(row[actionEarningsIndex]) : null;
    const clickEarnings = clickEarningsIndex >= 0 ? numberValue(row[clickEarningsIndex]) : null;
    // Prefer a network-provided total when present; otherwise sum the two earning types.
    // Never add the action/click components to an existing total (double counting).
    const hasComponentColumns = actionEarningsIndex >= 0 || clickEarningsIndex >= 0;
    // Blank numeric cells in a Custom ID report mean zero earnings, not zero clicks.
    // Reject nonblank malformed components rather than silently interpreting them as zero.
    const invalidComponents = [actionEarningsIndex, clickEarningsIndex].some((index) => {
      if (index < 0) return false;
      const value = String(row[index] ?? "").trim();
      return value !== "" && numberValue(value) === null;
    });
    const malformedTotal = earningsIndex >= 0 && String(row[earningsIndex] ?? "").trim() !== "" && reportedTotal === null;
    const rowEarnings = malformedTotal ? null : reportedTotal !== null ? reportedTotal
      : hasComponentColumns && !invalidComponents ? (actionEarnings ?? 0) + (clickEarnings ?? 0) : null;
    if (rowEarnings === null) {
      invalidFinancialRows += 1;
      continue;
    }
    const rowClicks = clicksIndex >= 0 ? countValue(row[clicksIndex]) : 0;
    const rowOrders = ordersIndex >= 0 ? countValue(row[ordersIndex]) : 0;
    const group = buckets[bucket];
    group.rows += 1;
    group.clicks += rowClicks;
    group.transactions += rowOrders;
    group.networkReportedCommissions = Math.round((group.networkReportedCommissions + rowEarnings + Number.EPSILON) * 100) / 100;
    const bucketTransactionId = idIndex >= 0 ? String(row[idIndex] ?? "").trim() : "";
    if (bucketTransactionId) bucketIds[bucket].add(bucketTransactionId);
    // A matching click is not a commission.
    const date = dateIndex >= 0 ? dateValue(row[dateIndex]) : null;
    if (allowedCustomId && confirmed) {
      matchedIds.add(allowedCustomId);
      matchedClicks += Math.max(0, rowClicks);
      if (date) {
        const item = daily.get(date) || { date, clicks: 0, orders: 0, earnings: 0 };
        item.clicks += Math.max(0, rowClicks);
        daily.set(date, item);
      }
    }
    // Include zero-commission lines in identity checks, but count only orders
    // attached to eligible positive commissions below.
    if (completeOrderEvidence && bucket === "matched" && bucketTransactionId) {
      const orderId = String(row[orderColumns[0]] ?? "").trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(orderId) ||
          /^(?:none|null|unknown|na|0+)$/i.test(orderId) ||
          (orderByTransaction.has(bucketTransactionId) && orderByTransaction.get(bucketTransactionId) !== orderId)) {
        completeOrderEvidence = false;
      } else {
        orderByTransaction.set(bucketTransactionId, orderId);
      }
    }
    if (!(bucket === "matched" && bucketTransactionId && rowEarnings > 0) || blockedTransactions.has(bucketTransactionId)) continue;
    earnings += rowEarnings;
    revenueRowClicks += rowClicks;
    orders += rowOrders;
    acceptedRows += 1;

    if (idIndex >= 0) {
      const id = String(row[idIndex] ?? "").trim();
      if (id) {
        uniqueTransactions.add(id);
        const existingEvidence = transactionEvidence.get(id) || {
          providerEvidenceId: id,
          customId: allowedCustomId,
          occurredAt: null,
          confirmedRevenueUSD: 0,
          status: "provider_confirmed",
        };
        existingEvidence.confirmedRevenueUSD += rowEarnings;
        const evidenceDate = dateIndex >= 0 ? dateValue(row[dateIndex]) : null;
        if (evidenceDate && (!existingEvidence.occurredAt || evidenceDate < existingEvidence.occurredAt.slice(0, 10))) {
          existingEvidence.occurredAt = `${evidenceDate}T00:00:00.000Z`;
        }
        transactionEvidence.set(id, existingEvidence);
      }
    }

    if (date) {
      const item = daily.get(date) || { date, clicks: 0, orders: 0, earnings: 0 };
      item.earnings += rowEarnings;
      daily.set(date, item);
    }
  }

  if (reportRows.length && !Object.values(buckets).some((bucket) => bucket.rows > 0)) throw new Error("EPN report contains no usable USD reporting rows");
  if (idIndex >= 0 && uniqueTransactions.size) orders = uniqueTransactions.size;
  for (const [key, ids] of Object.entries(bucketIds)) {
    if (ids.size) buckets[key].transactions = ids.size;
  }

  if (detailRowsWithoutTransactionId > 0) warnings.push(`${detailRowsWithoutTransactionId} report row(s) lack a transaction ID and cannot establish revenue; reconciliation required.`);
  if (invalidFinancialRows > 0) warnings.push(`${invalidFinancialRows} report row(s) contain invalid or unsupported financial values; reconciliation required.`);
  const roundedEarnings = Math.round((earnings + Number.EPSILON) * 100) / 100;
  if (invalidMetricRows > 0) warnings.push("Invalid click or order counts were excluded; reported counts may be incomplete and EPC is unavailable until reconciliation.");
  const epc = invalidMetricRows === 0 && matchedClicks > 0 ? Math.round(((roundedEarnings / matchedClicks) + Number.EPSILON) * 10000) / 10000 : null;
  const hasOrders = ordersIndex >= 0 || idIndex >= 0;
  const hasClicks = clicksIndex >= 0;
  for (const item of transactionEvidence.values()) {
    const day = item.occurredAt?.slice(0, 10);
    if (day && daily.has(day)) daily.get(day).orders += 1;
  }
  const dailyRows = [...daily.values()]
    .map((item) => ({ ...item, earnings: Math.round((item.earnings + Number.EPSILON) * 100) / 100, epc: invalidMetricRows === 0 && item.clicks > 0 ? Math.round(((item.earnings / item.clicks) + Number.EPSILON) * 10000) / 10000 : null }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const evidence = [...transactionEvidence.values()]
    .map((item) => ({
      ...item,
      confirmedRevenueUSD: Math.round((item.confirmedRevenueUSD + Number.EPSILON) * 100) / 100,
    }))
    .sort((a, b) => a.providerEvidenceId.localeCompare(b.providerEvidenceId));

  return {
    source: "ebay_partner_network_csv",
    verificationVersion: 1,
    reconciliationRequired: idIndex < 0 || blockedTransactions.size > 0 || detailRowsWithoutTransactionId > 0 || invalidFinancialRows > 0,
    status: acceptedRows === 0 ? "EPN report imported; no confirmed BlindBoxAI attribution" : hasClicks && hasOrders ? "Connected from EPN report" : "EPN report connected; some metrics unavailable in this report type",
    orders: hasOrders ? orders : null,
    // Only count orders represented by matched, approved commission lines.
    confirmedCommissionOrders: completeOrderEvidence && uniqueTransactions.size > 0 &&
      !blockedTransactions.size && !detailRowsWithoutTransactionId && !invalidFinancialRows &&
      !buckets.pending.rows && !buckets.reversed.rows ? new Set([...uniqueTransactions].map(id => orderByTransaction.get(id))).size : null,
    earnings: roundedEarnings,
    epc,
    networkClicks: hasClicks ? matchedClicks : null,
    revenueRowClicks,
    reportType,
    warning: warnings.join(" ") || null,
    acceptedRows,
    rowsParsed,
    providerTransactionsParsed: providerTransactionIds.size,
    detailRowsWithoutTransactionId,
    invalidFinancialRows,
    buckets,
    matchedCustomIds: [...matchedIds].sort(),
    matchedClicks,
    dataFrom: dailyRows[0]?.date || null,
    dataThrough: dailyRows.at(-1)?.date || null,
    importedAt: now.toISOString(),
    daily: dailyRows,
    evidence,
  };
}
