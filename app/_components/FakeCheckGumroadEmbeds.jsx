"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";

// These are the owner's own Gumroad products, not eBay or Amazon affiliate listings.
// Keep the product IDs explicit: Gumroad's official embed widget uses these IDs.
const PRODUCTS = Object.freeze([
  Object.freeze({
    id: "bjfpgf",
    title: "The Fake-Check Field Guide — Pop Mart and Pokémon",
    url: "https://ubiquity6.gumroad.com/l/bjfpgf",
    price: "$7",
    format: "13-page PDF with printable checklist",
    cta: "Get the $7 Fake-Check Field Guide",
  }),
  Object.freeze({
    id: "fxloos",
    title: "Sports Card Collecting Series — Beginner, Novice and Pro (3 volumes)",
    url: "https://ubiquity6.gumroad.com/l/fxloos",
    price: "$29",
    format: "3 volumes · EPUB + PDF · 35 chapters",
    cta: "Get the $29 Sports Card Series",
  }),
]);

const PREVIEW_FLAG = "blindboxai_gumroad_previews_once";

export default function FakeCheckGumroadEmbeds() {
  const pathname = usePathname();
  // A route change remounts the preview before the first render, not after an effect.
  return <RouteScopedPreviews key={pathname ?? ""} pathname={pathname} />;
}

function RouteScopedPreviews({ pathname }) {
  const [enabled, setEnabled] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const handledPath = useRef(null);

  useEffect(() => {
    // Strict Mode replays effects on the same mount; consume consent only once per route.
    if (!pathname || handledPath.current === pathname) return;
    handledPath.current = pathname;
    // A new route must never inherit the previous route's preview state.
    setEnabled(false);
    setLoaded(false);
    setLoadFailed(false);
    try {
      const requestedPath = window.sessionStorage.getItem(PREVIEW_FLAG);
      if (requestedPath !== null) window.sessionStorage.removeItem(PREVIEW_FLAG);
      if (requestedPath === pathname) setEnabled(true);
    } catch {
      // If storage is blocked, visitors still have direct Gumroad links.
    }
  }, [pathname]);

  function requestPreviews() {
    if (!pathname) return;
    if (enabled) return;
    try {
      window.sessionStorage.setItem(PREVIEW_FLAG, pathname);
      // A full reload avoids re-running Gumroad's injected bundle in a SPA.
      // Preserve source/campaign query parameters for attribution.
      window.location.reload();
    } catch {
      // Private browsing may block sessionStorage; try without a reload.
      setEnabled(true);
    }
  }

  return (
    <aside
      data-testid="fake-check-gumroad-embeds"
      aria-label="Gumroad collector guide and sports card bundle"
      style={{ marginTop: 18, padding: "16px", border: "1px solid var(--line)", borderRadius: 12 }}
    >
      <h3 style={{ fontSize: "1.1rem", marginBottom: 8 }}>Collector guides and card bundles</h3>
      <p style={{ marginBottom: 12 }}>
        Take the full checklists further: get the printable Fake-Check guide or the
        three-volume Sports Card Series, then complete any purchase securely on Gumroad.
        These educational resources do not authenticate or appraise collectibles.
      </p>
      <button
          type="button"
          data-testid="load-gumroad-product-previews"
          onClick={requestPreviews}
          style={{
            border: "1px solid var(--verify)",
            borderRadius: 8,
            background: "var(--verify)",
            color: "#fff",
            padding: "11px 15px",
            fontWeight: 600,
            cursor: "pointer",
            marginBottom: 14,
          }}
        >
          {enabled ? "Gumroad previews requested" : "Show the two Gumroad product previews"}
        </button>
      <div id="gumroad-product-choices" style={{ display: "grid", gap: 16 }}>
        {PRODUCTS.map((product) => (
          <section
            key={product.id}
            aria-label={product.title}
            style={{ padding: 12, border: "1px solid var(--line)", borderRadius: 10, background: "#fff" }}
          >
            <h4 style={{ fontSize: "0.95rem", marginBottom: 8 }}>{product.title}</h4>
            <p style={{ fontSize: 13, margin: "0 0 10px", color: "var(--muted)" }}>
              {product.price} · {product.format}
            </p>
            {enabled ? (
              <div
                className="gumroad-product-embed"
                data-gumroad-product-id={product.id}
                data-testid={`gumroad-inline-${product.id}`}
              >
                <a href={product.url} target="_blank" rel="noopener noreferrer" data-bb-gumroad-product="true" style={{ display: "inline-block", border: "1px solid var(--verify)", borderRadius: 8, background: "var(--verify)", color: "#fff", padding: "10px 14px", fontWeight: 600, textDecoration: "none" }}>
                  {product.cta} on Gumroad
                </a>
              </div>
            ) : (
              <a href={product.url} target="_blank" rel="noopener noreferrer" data-bb-gumroad-product="true" style={{ display: "inline-block", border: "1px solid var(--verify)", borderRadius: 8, background: "var(--verify)", color: "#fff", padding: "10px 14px", fontWeight: 600, textDecoration: "none" }}>
                {product.cta} on Gumroad
              </a>
            )}
          </section>
        ))}
      </div>
      {enabled ? (
        <>
          <Script
            id="blindboxai-gumroad-product-embed"
            src="https://gumroad.com/js/gumroad-embed.js"
            strategy="afterInteractive"
            onReady={() => setLoaded(true)}
            onError={() => setLoadFailed(true)}
          />
          <p role="status" aria-live="polite" style={{ fontSize: 12, marginTop: 10, color: "var(--muted)" }}>
          {loadFailed
            ? "Product previews could not load. Use the direct Gumroad links above."
            : loaded
              ? "Gumroad preview script loaded. If previews do not appear, use the direct product links."
              : "Loading Gumroad product previews…"}
          </p>
        </>
      ) : (
        <p style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>
          Third-party Gumroad content loads only when you choose to show the previews.
        </p>
      )}
    </aside>
  );
}
