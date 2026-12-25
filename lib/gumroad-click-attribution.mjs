// Diagnostic first-party click intent only. Never change or follow a Gumroad URL.
// Fail closed: only exact owner-product URLs on a trusted, consented click
// produce a payload. Attribution is read from the current page query only;
// no referrer, storage, or visitor-supplied destination is trusted here.
const PRODUCT_HOSTS = new Set(["ubiquity6.gumroad.com", "gumroad.com"]);

function parseHref(href) {
  if (typeof href !== "string") return null;
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!PRODUCT_HOSTS.has(url.hostname)) return null;
  return url;
}

function productIdFromUrl(url) {
  if (url.hostname === "ubiquity6.gumroad.com") {
    const match = /^\/l\/([a-z0-9]{4,32})$/.exec(url.pathname);
    return match ? match[1] : null;
  }
  // gumroad.com/checkout?product=<id>&quantity=1 is the only checkout shape used.
  if (url.pathname !== "/checkout") return null;
  const product = String(url.searchParams.get("product") || "");
  return /^[a-z0-9]{4,32}$/.test(product) ? product : null;
}

export function gumroadProductId(href) {
  const url = parseHref(href);
  return url ? productIdFromUrl(url) : null;
}

export function gumroadClickPayload({ href, marker, pathname, search, trusted, consent, vertical }) {
  if (trusted !== true || consent !== true) return null;
  if (marker !== "true") return null;
  const url = parseHref(href);
  if (!url) return null;
  const productId = productIdFromUrl(url);
  if (!productId) return null;

  const params = new URLSearchParams(typeof search === "string" ? search : "");
  const single = (key, pattern) => {
    const values = params.getAll(key);
    if (values.length !== 1) return "";
    const value = values[0].trim().toLowerCase();
    return pattern.test(value) ? value : "";
  };
  const campaign = single("campaign", /^[a-z0-9][a-z0-9_-]{0,79}$/);
  const source = single("source", /^[a-z0-9][a-z0-9_-]{0,39}$/);
  const utmSource = single("utm_source", /^[a-z0-9][a-z0-9_-]{0,79}$/);
  const utmMedium = single("utm_medium", /^[a-z0-9][a-z0-9_-]{0,79}$/);
  const utmCampaign = single("utm_campaign", /^[a-z0-9][a-z0-9_-]{0,79}$/);
  const utmContent = single("utm_content", /^[a-z0-9][a-z0-9_-]{0,79}$/);

  const payload = {
    destination: "gumroad_direct",
    product_id: productId,
    path: String(pathname || "").slice(0, 120),
    vertical: vertical === "sc" || vertical === "tc" || vertical === "bb" ? vertical : "bb",
    source: source || utmSource || "direct",
    campaign: campaign || utmCampaign || "none",
  };
  if (utmSource) payload.utmSource = utmSource;
  if (utmMedium) payload.utmMedium = utmMedium;
  if (utmCampaign) payload.utmCampaign = utmCampaign;
  if (utmContent) payload.utmContent = utmContent;
  return payload;
}
