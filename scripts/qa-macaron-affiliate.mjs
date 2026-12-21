// Read-only affiliate smoke for exactly the reviewed Macaron sold-research links.
// Never follow the Location header, call GET on an outbound route, or log IDs.
import { auditEpnUrl } from "../lib/affiliate-policy.mjs";

const origin = "https://blindboxai.com";
const path = "/api/out/ebay";
const slug = "labubu-the-monsters-exciting-macaron";
const figures = ["Sesame Bean", "Sea Salt Coconut", "Green Grape", "Lychee Berry", "Soymilk", "Toffee", "Chestnut Cocoa"];
const retired = "Blueberry Macaron";
const queryPrefix = "POPMART (Labubu) The Monsters: Exciting Macaron ";
const targetKeys = ["_nkw", "LH_Sold", "LH_Complete", "mkcid", "mkrid", "siteid", "campid", "toolid", "mkevt", "customid"];

function fail(message) {
  throw new Error(message);
}

function requestUrl(figure, kind = "sold") {
  const url = new URL(path, origin);
  url.search = new URLSearchParams({ series: slug, figure, kind, placement: "series_table", itemSlug: figure });
  return url;
}

// The server-rendered page uses ordinary HTML anchors. Read quoted and unquoted
// attributes as tokens so data-href and repeated href cannot stand in for a link.
function decodeAttribute(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, entity => {
    const token = entity.slice(1, -1).toLowerCase();
    const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
    if (Object.hasOwn(named, token)) return named[token];
    const number = token.startsWith("#x") ? Number.parseInt(token.slice(2), 16) : Number(token.slice(1));
    return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : "\ufffd";
  });
}

function candidateOutbound(value) {
  // Inspect the raw/decoded path as well as the URL parser's normalized path.
  // A malformed candidate is still a candidate; it must not be silently lost.
  const mentionsRoute = text => text.toLowerCase().includes(path);
  if (mentionsRoute(value)) return true;
  try { if (mentionsRoute(decodeURIComponent(value))) return true; } catch {}
  try { return mentionsRoute(new URL(value, origin).pathname); } catch { return false; }
}

function verifyRenderedLinks(html) {
  const sold = new Set();
  const active = new Set();
  for (const tag of html.matchAll(/<a(?=\s|>)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = [...tag[0].matchAll(/\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)]
      .map(match => ({ name: match[1].toLowerCase(), value: decodeAttribute(match[2] ?? match[3] ?? match[4] ?? "") }));
    const candidates = attributes.filter(attr => candidateOutbound(attr.value));
    if (candidates.length === 0) continue;
    const hrefs = attributes.filter(attr => attr.name === "href");
    if (candidates.length !== 1 || candidates[0].name !== "href" || hrefs.length !== 1) {
      fail("Macaron catalog contains a malformed affiliate anchor");
    }
    let url;
    try { url = new URL(hrefs[0].value, origin); } catch { fail("Macaron catalog contains a malformed affiliate URL"); }
    const figure = url.searchParams.get("figure");
    const kind = url.searchParams.get("kind");
    if (!figures.includes(figure) || !["sold", "active"].includes(kind) || url.href !== requestUrl(figure, kind).href) {
      fail("Macaron catalog contains an unexpected affiliate link");
    }
    // Active links may legitimately appear when market evidence becomes eligible.
    // Validate their shape but never request them as part of sold-only smoke.
    const observed = kind === "sold" ? sold : active;
    if (observed.has(figure)) fail("Macaron catalog contains a duplicate affiliate link");
    observed.add(figure);
  }
  if (sold.size !== figures.length) fail("Macaron catalog is missing reviewed sold-research links");
}

async function head(figure, fetchFn) {
  try {
    return await fetchFn(requestUrl(figure).href, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "user-agent": "BlindBoxAI-read-only-QA/1.0" },
    });
  } catch {
    fail("Macaron affiliate HEAD request failed");
  }
}

function verifiedTarget(response, figure) {
  try {
    const cacheControl = response.headers.get("cache-control") || "";
    // Reject ambiguous quoted directives, including a no-store-like token in a quoted value.
    if (response.status !== 302 || /"/.test(cacheControl) ||
        !cacheControl.split(",").some(directive => directive.trim().toLowerCase() === "no-store")) return null;
    const url = new URL(response.headers.get("location") || "");
    if (url.origin !== "https://www.ebay.com" || url.pathname !== "/sch/i.html" ||
        url.username || url.password || url.hash ||
        url.searchParams.get("_nkw") !== queryPrefix + figure) return null;
    const keys = [...url.searchParams.keys()];
    if (keys.length !== targetKeys.length || targetKeys.some(key => url.searchParams.getAll(key).length !== 1)) return null;
    if (!auditEpnUrl(url, { kind: "sold", requireTracking: true }).ok) return null;
    // Untagged series links use the independently pinned per-figure ID format.
    if (url.searchParams.get("customid") !== "bb.none." + figure.toLowerCase().replaceAll(" ", "-")) return null;
    return { customId: url.searchParams.get("customid"), campaign: url.searchParams.get("campid") };
  } catch {
    return null;
  }
}

export async function verifyMacaronAffiliateDestinations(html, fetchFn = fetch) {
  verifyRenderedLinks(html);
  const customIds = new Set();
  const campaigns = new Set();
  for (const figure of figures) {
    const response = await head(figure, fetchFn);
    const target = verifiedTarget(response, figure);
    if (!target || customIds.has(target.customId)) fail("Macaron affiliate destination is invalid or duplicated");
    customIds.add(target.customId);
    campaigns.add(target.campaign);
  }
  if (campaigns.size !== 1) fail("Macaron affiliate destinations disagree on campaign");
  const denied = await head(retired, fetchFn);
  if (denied.status !== 404 || denied.headers.has("location")) fail("Macaron retired identity was not rejected");
  return { verified: figures.length, retiredRejected: 1 };
}
