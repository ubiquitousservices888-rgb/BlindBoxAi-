import Link from "next/link";
import FakeCheckGumroadEmbeds from "../../_components/FakeCheckGumroadEmbeds";

// Owned landing route for video/social viewers. Reads campaign attribution
// per request so tagged links keep source/campaign through to Gumroad clicks.
// Product facts below mirror the live Gumroad listings checked 2026-12-25;
// re-verify price/format before reusing this copy in a campaign.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Fake-Check Field Guide — Pop Mart + Pokémon checks | BlindBoxAI",
  description:
    "Run a 60-second sourced check on Pop Mart blind boxes, Labubu and Pokémon cards before you buy. $7, 13-page PDF with printable checklist. Educational only; not an authentication certificate.",
};

export default function FakeCheckLandingPage() {
  return (
    <main style={{ width: "min(760px,calc(100% - 32px))", margin: "36px auto 80px" }}>
      <p style={{ fontFamily: "monospace", opacity: 0.72 }}>BLINDBOXAI · FAKE-CHECK FIELD GUIDE</p>
      <h1>Before you buy—or while the return window is open—run a 60-second check</h1>
      <p style={{ fontSize: "1.05rem", lineHeight: 1.65 }}>
        No single trick catches a counterfeit. This guide stacks quick, sourced checks for
        Pop Mart blind boxes, Labubu and Pokémon cards so you can triage a listing in about
        a minute—and repeat the checks the day the item arrives.
      </p>

      <section style={{ marginTop: 24 }} aria-label="What is inside">
        <h2>What you get</h2>
        <ul style={{ lineHeight: 1.7 }}>
          <li>The 60-second check to run on every listing</li>
          <li>How to read sold prices so a “deal” doesn’t fool you</li>
          <li>Pop Mart box, code, figure and Labubu checks (teeth, ears, foot stamps, UV stamp, resealed boxes)</li>
          <li>Pokémon checks: collector number first, print and text, back, holo, weight</li>
          <li>11 side-by-side real-vs-fake drawings and a printable one-page checklist</li>
          <li>What to do if it’s fake: buyer-protection windows and eBay Authenticity Guarantee</li>
        </ul>
        <p style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10 }}>
          <strong>$7 · 13-page PDF (US Letter)</strong> with printable checklist. Educational only;
          not an authentication certificate. BlindBoxAI is independent and not affiliated with
          Pop Mart, The Pokémon Company, Nintendo, or eBay. Always confirm with the maker’s
          official verification steps and images before buying.
        </p>
      </section>

      <section style={{ marginTop: 24 }} aria-label="Get the guides">
        <h2>Get the guides on Gumroad</h2>
        <p style={{ lineHeight: 1.65 }}>
          Checkout is completed securely on Gumroad. The Sports Card Collecting Series
          ($29, 3 volumes in EPUB + PDF, 35 chapters) is for collectors who want the
          beginner-to-pro path—sold-price reading, protection, and grading decisions.
        </p>
        <FakeCheckGumroadEmbeds />
      </section>

      <section style={{ marginTop: 24 }} aria-label="Before you buy">
        <h2>Before you pay</h2>
        <ol style={{ lineHeight: 1.7 }}>
          <li>Run the listing check: seller photos, sold prices, and red flags.</li>
          <li>When the item arrives, repeat the checks while your buyer-protection window is open.</li>
          <li>If anything conflicts, pause and verify through official channels before keeping or grading it.</li>
        </ol>
      </section>

      <p style={{ marginTop: 30, fontSize: 13, opacity: 0.78 }}>
        BlindBoxAI may earn a commission from qualifying eBay purchases linked from series pages.
        Gumroad products above are sold by Ubiquitous Services on Gumroad.
      </p>
      <p><Link href="/">← Back to BlindBoxAI</Link></p>
    </main>
  );
}
