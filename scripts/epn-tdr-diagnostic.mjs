import { inspectEpnTdr, epnFailureCode } from "../lib/epn-tdr-api.mjs";

// This diagnostic runs in a public GitHub repository. Never print private
// EPN transactions, commission values, URLs, Account SID or Auth Token.
const missing = ["EPN_ACCOUNT_SID", "EPN_REPORTING_ACCESS_TOKEN"].filter(name => !process.env[name]);
if (process.env.EPN_REPORTING_CURRENCY !== "USD") missing.push("EPN_REPORTING_CURRENCY");
const configured = missing.length === 0;
try {
  if (!configured) {
    throw new Error("Incomplete reporting configuration");
  }
  const summary = await inspectEpnTdr({
    accountSid: process.env.EPN_ACCOUNT_SID,
    authToken: process.env.EPN_REPORTING_ACCESS_TOKEN,
  });
  if (summary.reportType !== "transaction_detail" || summary.persisted !== false) {
    throw new Error("TDR inspection did not pass read-only checks");
  }
  console.log("EPN_TDR_AUTH_READ: PASS");
  console.log("EPN_TDR_REPORT_TYPE: transaction_detail");
  console.log("EPN_TDR_EVIDENCE_PERSISTED: false");
  console.log("EPN_TDR_PRIVATE_FINANCIAL_VALUES_LOGGED: false");
} catch (error) {
  const reason = configured ? epnFailureCode(error) : "CONFIG";
  if (reason === "CONFIG") {
    console.error("EPN_TDR_CONFIG_CHECK: " + (configured ? "credential format" : missing.join(", ")));
  }
  console.error("EPN_TDR_AUTH_READ: FAILED; category=" + reason + "; no report imported");
  process.exitCode = 1;
}
