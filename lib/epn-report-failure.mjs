// Public vocabulary only. Never display provider text, URLs, headers or CSV.
const advice = Object.freeze({
  CONFIG: "Check the private EPN reporting settings for missing values, extra spaces or line breaks.",
  AUTH: "The reporting API returned 401. Verify the EPN Account SID and Reporting Auth Token as a pair in private settings.",
  FORBIDDEN: "The reporting API returned 403. Check whether this account has reporting API access.",
  REQUEST: "The reporting API rejected the report request. Check its endpoint, date range and filters.",
  LIMITED: "The reporting API rate limit was reached. Wait before trying again.",
  PROVIDER: "The reporting service returned a server error. Try again later.",
  TRANSPORT: "No complete direct response arrived. Check for a timeout, redirect or network failure.",
  SIZE: "The report exceeded the size limit or had an invalid length. Check the reporting window.",
  FORMAT: "Neither CSV nor JSON returned a usable report format. Check the EPN report export settings. No earnings were verified.",
  JSON_SCHEMA: "The JSON report could not be verified as a complete transaction report. No earnings were imported.",
  VALIDATION: "The report failed validation. Check transaction IDs, USD currency and required columns.",
  UNKNOWN: "The reporting check failed without a recognized cause.",
});

export function epnFailureAdvice(code) {
  return typeof code === "string" && Object.hasOwn(advice, code) ? advice[code] : advice.UNKNOWN;
}
