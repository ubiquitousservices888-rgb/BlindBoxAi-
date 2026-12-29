"use client";

import { track } from "@vercel/analytics";
import { tcgplayerClickPayload } from "../../lib/tcgplayer-click-attribution.mjs";
import { gumroadClickPayload } from "../../lib/gumroad-click-attribution.mjs";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { isValidSource, verticalFromSource } from "../../lib/attribution.mjs";
import {
  normalizeAttributionSource,
  normalizeCampaignId,
  normalizeSource,
} from "../../lib/campaign-attribution.mjs";
import {
  capturePostHogEvent,
  capturePostHogPageView,
  isAnalyticsConsentGranted,
  POSTHOG_CONSENT_STORAGE_KEY,
} from "../../lib/posthog-client.mjs";

const ATTRIBUTION_STORAGE_KEY = "bbai_src";
const CAMPAIGN_STORAGE_KEY = "bbai_campaign";
const CAMPAIGN_SOURCE_STORAGE_KEY = "bbai_campaign_source";
const UTM_SOURCE_STORAGE_KEY = "bbai_utm_source";
const UTM_MEDIUM_STORAGE_KEY = "bbai_utm_medium";
const UTM_CAMPAIGN_STORAGE_KEY = "bbai_utm_campaign";
const UTM_CONTENT_STORAGE_KEY = "bbai_utm_content";
const LANDING_SOURCE_STORAGE_KEY = "bbai_landing_source_v1";

const privateReportingPath = path => String(path || "").startsWith("/owner-dashboard/epn-check");

function analyticsAllowed() {
  return isAnalyticsConsentGranted();
}

function safeLandingSource() {
  const params = new URLSearchParams(window.location.search);
  const utm = normalizeAttributionSource(params.get("utm_source"));
  if (utm !== "none") return utm;
  try {
    if (document.referrer) return new URL(document.referrer).hostname.replace(/^www\./, "").slice(0, 80);
  } catch {}
  return "direct";
}

function captureLandingAttributionSource() {
  try {
    const params = new URLSearchParams(window.location.search);
    const incoming = normalizeAttributionSource(
      params.get("utm_source") || params.get("source"),
    );
    if (incoming !== "none") {
      sessionStorage.setItem(LANDING_SOURCE_STORAGE_KEY, incoming);
      return incoming;
    }

    const stored = normalizeAttributionSource(sessionStorage.getItem(LANDING_SOURCE_STORAGE_KEY));
    if (stored !== "none") return stored;

    if (document.referrer) {
      const ref = new URL(document.referrer);
      if (ref.origin !== window.location.origin) {
        const external = normalizeAttributionSource(ref.hostname.replace(/^www\./, "").replace(/\./g, "_"));
        if (external !== "none") {
          sessionStorage.setItem(LANDING_SOURCE_STORAGE_KEY, external);
          return external;
        }
      }
    }
  } catch {}
  return "none";
}

function captureValidatedAttribution() {
  try {
    const existing = sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (isValidSource(existing)) return existing;

    const candidate = String(new URLSearchParams(window.location.search).get("src") || "").toLowerCase();
    if (!isValidSource(candidate)) return "none";

    sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, candidate);
    return candidate;
  } catch {
    return "none";
  }
}

function captureCampaignAttribution() {
  try {
    const params = new URLSearchParams(window.location.search);
    const queryCampaignId =
      normalizeCampaignId(params.get("campaign")) ||
      normalizeCampaignId(params.get("utm_campaign"));
    const utmSource = normalizeAttributionSource(params.get("utm_source"));
    const utmMedium = normalizeAttributionSource(params.get("utm_medium"));
    const utmCampaign = normalizeCampaignId(params.get("utm_campaign"));
    const utmContent = normalizeAttributionSource(params.get("utm_content"));

    if (queryCampaignId || utmSource !== "none") {
      const campaignSource = normalizeSource(
        params.get("source") || (utmSource !== "none" ? utmSource : "social"),
      );
      if (queryCampaignId) sessionStorage.setItem(CAMPAIGN_STORAGE_KEY, queryCampaignId);
      sessionStorage.setItem(CAMPAIGN_SOURCE_STORAGE_KEY, campaignSource);
      if (utmSource !== "none") sessionStorage.setItem(UTM_SOURCE_STORAGE_KEY, utmSource);
      if (utmMedium !== "none") sessionStorage.setItem(UTM_MEDIUM_STORAGE_KEY, utmMedium);
      if (utmCampaign) sessionStorage.setItem(UTM_CAMPAIGN_STORAGE_KEY, utmCampaign);
      if (utmContent !== "none") sessionStorage.setItem(UTM_CONTENT_STORAGE_KEY, utmContent);
      return {
        campaignId: queryCampaignId,
        campaignSource,
        utmSource: utmSource !== "none" ? utmSource : "",
        utmMedium: utmMedium !== "none" ? utmMedium : "",
        utmCampaign,
        utmContent: utmContent !== "none" ? utmContent : "",
      };
    }

    const storedCampaignId = normalizeCampaignId(sessionStorage.getItem(CAMPAIGN_STORAGE_KEY));
    const storedSource = normalizeAttributionSource(sessionStorage.getItem(CAMPAIGN_SOURCE_STORAGE_KEY));
    return {
      campaignId: storedCampaignId,
      campaignSource: storedSource !== "none" ? normalizeSource(storedSource) : "",
      utmSource: normalizeAttributionSource(sessionStorage.getItem(UTM_SOURCE_STORAGE_KEY)) === "none"
        ? ""
        : normalizeAttributionSource(sessionStorage.getItem(UTM_SOURCE_STORAGE_KEY)),
      utmMedium: normalizeAttributionSource(sessionStorage.getItem(UTM_MEDIUM_STORAGE_KEY)) === "none"
        ? ""
        : normalizeAttributionSource(sessionStorage.getItem(UTM_MEDIUM_STORAGE_KEY)),
      utmCampaign: normalizeCampaignId(sessionStorage.getItem(UTM_CAMPAIGN_STORAGE_KEY)),
      utmContent: normalizeAttributionSource(sessionStorage.getItem(UTM_CONTENT_STORAGE_KEY)) === "none"
        ? ""
        : normalizeAttributionSource(sessionStorage.getItem(UTM_CONTENT_STORAGE_KEY)),
    };
  } catch {
    return {
      campaignId: "",
      campaignSource: "",
      utmSource: "",
      utmMedium: "",
      utmCampaign: "",
      utmContent: "",
    };
  }
}
function currentAttribution(pathname) {
  let source = "none";
  try {
    const stored = sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (isValidSource(stored)) source = stored;
  } catch {}

  const vertical = verticalFromSource(source) ||
    (pathname.includes("sports-card") || pathname.includes("sports_card") ? "sc" :
      pathname.includes("trading-card") || pathname.includes("trading_card") || pathname.includes("tcg") ? "tc" : "bb");
  const campaign = captureCampaignAttribution();
  const landingSource = captureLandingAttributionSource();

  return { source, vertical, landingSource, ...campaign };
}

function captureFirstParty(event, payload = {}) {
  try {
    fetch("/api/analytics/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, ...payload }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

function destinationKind(href) {
  if (href.includes("/api/out/ebay")) return "ebay_affiliate";
  if (href.includes("/api/out/offer")) return "marketplace_offer";
  if (href.includes("/api/out/amazon")) return "amazon_affiliate";
  if (href.includes("/tools/buy-or-pass")) return "buy_or_pass";
  if (href.includes("/series/")) return "series_detail";
  return "internal_cta";
}

function isAffiliateDestination(destination) {
  return ["ebay_affiliate", "marketplace_offer", "amazon_affiliate"].includes(destination);
}

export default function CoreAnalytics() {
  const pathname = usePathname();
  const [allowed, setAllowed] = useState(false);
  const landingOnce = useRef(false);

  useEffect(() => {
    if (privateReportingPath(pathname)) return;
    captureLandingAttributionSource();
    setAllowed(analyticsAllowed());

    const onConsent = () => setAllowed(analyticsAllowed());
    const onStorage = (event) => {
      if (event.key !== POSTHOG_CONSENT_STORAGE_KEY && event.key !== null) return;
      setAllowed(analyticsAllowed());
    };

    window.addEventListener("blindboxai:consent", onConsent);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("blindboxai:consent", onConsent);
      window.removeEventListener("storage", onStorage);
    };
  }, [pathname]);

  useEffect(() => {
    if (!allowed || !pathname || privateReportingPath(pathname)) return;
    const path = pathname.slice(0, 120);
    const campaign = captureCampaignAttribution();
    const landingSource = captureLandingAttributionSource();
    const payload = {
      path,
      source: campaign.campaignSource || (landingSource !== "none" ? landingSource : "direct"),
      campaign: campaign.campaignId || "none",
      utmSource: campaign.utmSource,
      utmMedium: campaign.utmMedium,
      utmCampaign: campaign.utmCampaign,
      utmContent: campaign.utmContent,
    };
    track("page_view", payload);
    capturePostHogPageView(path, payload);
    captureFirstParty("page_view", payload);
  }, [allowed, pathname]);

  useEffect(() => {
    if (!allowed || privateReportingPath(pathname) || landingOnce.current) return;
    const campaign = captureCampaignAttribution();
    const landingSource = captureLandingAttributionSource();
    const source = campaign.campaignSource || (landingSource !== "none" ? landingSource : safeLandingSource());
    captureValidatedAttribution();
    const payload = {
      source,
      path: window.location.pathname.slice(0, 120),
      campaign: campaign.campaignId || "none",
      utmSource: campaign.utmSource,
      utmMedium: campaign.utmMedium,
      utmCampaign: campaign.utmCampaign,
      utmContent: campaign.utmContent,
    };
    try {
      if (sessionStorage.getItem("bbai_landing_source_recorded") === "1") { landingOnce.current = true; return; }
      landingOnce.current = true;
      track("landing_session_source", payload);
      capturePostHogEvent("landing_session_source", payload);
      captureFirstParty("landing_session_source", payload);
      sessionStorage.setItem("bbai_landing_source_recorded", "1");
    } catch {
      if (landingOnce.current) return;
      landingOnce.current = true;
      track("landing_session_source", payload);
      capturePostHogEvent("landing_session_source", payload);
      captureFirstParty("landing_session_source", payload);
    }
  }, [allowed, pathname]);

  useEffect(() => {
    if (privateReportingPath(pathname)) return;
    const onClick = (event) => {
      const anchor = event.target?.closest?.("a[href]");
      if (!anchor) return;
      const href = String(anchor.getAttribute("href") || "");
      if (anchor.hasAttribute("data-bb-tcgplayer-offer")) {
        const payload = tcgplayerClickPayload({
          href, marker: anchor.getAttribute("data-bb-tcgplayer-offer"),
          pathname: window.location.pathname, search: window.location.search,
          trusted: event.isTrusted, consent: allowed && isAnalyticsConsentGranted(),
        });
        if (payload) captureFirstParty("commerce_intent_click", payload);
        return;
      }
      if (anchor.hasAttribute("data-bb-gumroad-product")) {
        if (event.isTrusted !== true || !allowed || !isAnalyticsConsentGranted()) return;
        const payload = gumroadClickPayload({
          href, marker: anchor.getAttribute("data-bb-gumroad-product"),
          pathname: window.location.pathname, search: window.location.search,
          trusted: true, consent: true,
          vertical: currentAttribution(window.location.pathname).vertical,
        });
        if (payload) {
          track("commerce_intent_click", payload);
          capturePostHogEvent("commerce_intent_click", payload);
          captureFirstParty("commerce_intent_click", payload);
        }
        return;
      }
      if (!href.startsWith("/")) return;
      const destination = destinationKind(href);
      if (destination === "internal_cta" && !href.includes("shop") && !href.includes("buy")) return;

      const attribution = currentAttribution(window.location.pathname);
      const outboundSource = attribution.campaignSource ||
        (attribution.source !== "none" ? attribution.source : attribution.landingSource);
      const effectiveSource = outboundSource !== "none" ? outboundSource : "none";

      if (allowed && isAnalyticsConsentGranted()) {
        const payload = {
          destination,
          path: window.location.pathname.slice(0, 120),
          vertical: attribution.vertical,
          source: effectiveSource,
          campaign: attribution.campaignId || "none",
          utmSource: attribution.utmSource,
          utmMedium: attribution.utmMedium,
          utmCampaign: attribution.utmCampaign,
          utmContent: attribution.utmContent,
        };
        track("commerce_intent_click", payload);
        capturePostHogEvent("commerce_intent_click", payload);
        captureFirstParty("commerce_intent_click", payload);
      }

      if (!isAffiliateDestination(destination)) return;

      try {
        const target = new URL(href, window.location.origin);
        if (attribution.campaignId) target.searchParams.set("campaign", attribution.campaignId);
        if (effectiveSource !== "none") target.searchParams.set("source", effectiveSource);

        if (destination === "ebay_affiliate") {
          if (target.pathname !== "/api/out/ebay" && target.pathname !== "/api/out/ebay-live") return;
          target.searchParams.set("vertical", attribution.vertical);
          if (target.pathname === "/api/out/ebay" && !target.searchParams.get("itemSlug")) {
            target.searchParams.set("itemSlug", target.searchParams.get("figure") || window.location.pathname.split("/").filter(Boolean).pop() || "item");
          }
        }

        const decoratedHref = target.pathname + target.search + target.hash;
        anchor.setAttribute("href", decoratedHref);

        const preserveNativeNavigation =
          String(anchor.target || "").toLowerCase() === "_blank" ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey;

        if (preserveNativeNavigation) return;

        event.preventDefault();
        window.location.assign(decoratedHref);
      } catch {}
    };

    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, [allowed, pathname]);

  return null;
}
