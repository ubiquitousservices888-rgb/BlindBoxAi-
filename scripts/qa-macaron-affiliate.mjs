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

function requestUrl(figure) {
  const url = new URL(path, origin);
  url.search = new URLSearchParams({ series: slug, figure, kind: "sold", placement: "series_table", itemSlug: figure });
  return url;
}

function verifyRenderedLinks(html) {
  const observed = new Set();
  for (const match of html.matchAll(/<a(?=\s)[^>]*?\shref="([^"]+)"/gi)) {
    let url;
    try { url = new URL(match[1].replaceAll("&amp;", "&"), origin); } catch { continue; }
    if (url.pathname !== path || url.searchParams.get("series") !== slug || url.searchParams.get("kind") !== "sold") continue;
    const figure = url.searchParams.get("figure");
    if (!figures.includes(figure) || url.href !== requestUrl(figure).href) {
      fail("Macaron catalog contains an unexpected sold-research link");
    }
    if (observed.has(figure)) fail("Macaron catalog contains a duplicate sold-research link");
    observed.add(figure);
  }
  if (observed.size !== figures.length) fail("Macaron catalog is missing reviewed sold-research links");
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
    if (response.status !== 302 || !/\bno-store\b/i.test(response.headers.get("cache-control") || "")) return null;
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
