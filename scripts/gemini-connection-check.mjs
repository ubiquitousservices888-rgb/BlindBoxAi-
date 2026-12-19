// Explicitly invoked, read-only Google Gemini API credential and model-discovery check.
// No generation, token-counting, payment, or model execution occurs here.
const ORIGIN = 'https://generativelanguage.googleapis.com';
const API_URL = `${ORIGIN}/v1beta/models?pageSize=100`;
export async function checkGeminiModels({ apiKey, fetchImpl = fetch } = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) return { status: 'UNKNOWN', reason: 'key_missing' };
  const models = [];
  const seen = new Set();
  let pageToken;
  for (let page = 0; page < 10; page++) {
    const url = new URL(API_URL);
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { 'x-goog-api-key': apiKey, 'Accept': 'application/json' }
    });
    if (!res || res.redirected || res.status !== 200) return { status: 'FAIL', reason: 'provider_http_error', httpStatus: res?.status ?? null };
    const obj = await res.json();
    if (!obj || !Array.isArray(obj.models)) return { status: 'FAIL', reason: 'unexpected_provider_schema' };
    for (const m of obj.models) {
      if (typeof m.name === 'string' && /^models\/[a-zA-Z0-9._-]{1,100}$/.test(m.name)) {
        models.push({ name: m.name, generateContent: Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent') });
      }
    }
    if (!obj.nextPageToken) return { status: 'PASS', modelCount: models.length, models };
    if (typeof obj.nextPageToken !== 'string' || seen.has(obj.nextPageToken)) return { status: 'FAIL', reason: 'pagination_invalid' };
    pageToken = obj.nextPageToken;
    seen.add(pageToken);
  }
  return { status: 'UNKNOWN', reason: 'pagination_limit', seenModels: models.length };
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  checkGeminiModels({ apiKey: process.env.GEMINI_API_KEY }).then(r => {
    // Deliberately no raw responses, request headers or credential values in logs.
    console.log(JSON.stringify(r));
    if (r.status !== 'PASS') process.exitCode = 1;
  }).catch(() => { console.log(JSON.stringify({ status: 'UNKNOWN', reason: 'network_or_parse_failure' })); process.exitCode = 1; });
}
