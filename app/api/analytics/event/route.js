import { NextResponse } from "next/server";

import { recordAnalyticsEvent } from "../../../../lib/supabase-telemetry.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set([
  "page_view",
  "landing_session_source",
  "commerce_intent_click",
  "waitlist_signup",
]);

function cleanText(value, max = 120) {
  return String(value ?? "")
    .replace(/[\r\n\t]/g, " ")
    .replace(/[^a-zA-Z0-9_./:-]/g, "")
    .slice(0, max);
}

function cleanDimension(value, max = 80) {
  const cleaned = cleanText(value, max);
  return cleaned && cleaned !== "none" ? cleaned : null;
}

function badRequest(message) {
  return NextResponse.json(
    { error: message },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return badRequest("Content-Type must be application/json.");
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return badRequest("Invalid JSON.");
  }

  const eventName = cleanText(body?.event, 50);
  if (!ALLOWED_EVENTS.has(eventName)) {
    return badRequest("Unsupported analytics event.");
  }

  const capturedAt = new Date().toISOString();
  const campaign = cleanDimension(body?.campaign);
  const metadata = {};
  const utmSource = cleanDimension(body?.utmSource);
  const utmMedium = cleanDimension(body?.utmMedium);
  const utmCampaign = cleanDimension(body?.utmCampaign);
  const utmContent = cleanDimension(body?.utmContent);
  if (utmSource) metadata.utmSource = utmSource;
  if (utmMedium) metadata.utmMedium = utmMedium;
  if (utmCampaign) metadata.utmCampaign = utmCampaign;
  if (utmContent) metadata.utmContent = utmContent;
  // Persist exact owner-product click intent in the existing JSON metadata column.
  // Client-supplied IDs are diagnostic only, never proof of an order or delivery.
  const productId = eventName === "commerce_intent_click" && body?.destination === "gumroad_direct" &&
    (body?.product_id === "bjfpgf" || body?.product_id === "fxloos") ? body.product_id : null;
  if (productId) metadata.product_id = productId;
  // Browser-supplied flags must never establish a confirmed signup.
  // Only the owned /api/waitlist storage path can set trusted confirmation metadata.

  const event = {
    schemaVersion: 1,
    namespace: "production",
    test: false,
    status: "observed",
    event: eventName,
    capturedAt,
    occurredAt: capturedAt,
    path: cleanDimension(body?.path, 140),
    source: cleanDimension(body?.source),
    destination: cleanDimension(body?.destination, 60),
    product_id: productId,
    campaign,
    contentId: cleanDimension(body?.contentId) || campaign,
    vertical: cleanDimension(body?.vertical, 20),
    metadata: Object.keys(metadata).length ? metadata : undefined,
    piiStored: false,
  };

  try {
    await recordAnalyticsEvent(event);
  } catch (cause) {
    console.error("analytics_event_log_failed", {
      event: eventName,
      message: cause instanceof Error ? cause.message : "Unknown Supabase error",
    });
    return NextResponse.json(
      { ok: false },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { ok: true },
    { status: 202, headers: { "Cache-Control": "no-store" } },
  );
}
