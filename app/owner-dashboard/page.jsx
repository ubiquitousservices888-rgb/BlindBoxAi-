import Link from "next/link";
import DashboardClient from "./DashboardClient";

export const metadata = {
  title: "Owner control room | BlindBoxAI",
  description: "Private owner dashboard for publish status, affiliate activity, and earnings.",
  robots: { index: false, follow: false },
};

export default function OwnerDashboardPage() {
  return (
    <main style={{ width: "min(920px, calc(100% - 32px))", margin: "40px auto 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <h1>BlindBoxAI owner dashboard</h1>
        <Link href="/media-upload" style={{ display: "inline-block", padding: "13px 16px", borderRadius: 10, background: "#facc15", color: "#111827", fontWeight: 800, textDecoration: "none" }}>
          UPLOAD NEW REVIEW VIDEO
        </Link>
      </header>
      <DashboardClient />
      <nav aria-label="Affiliate tools" style={{ marginTop: 24 }}>
        <p><Link href="/owner-dashboard/epn-check">Test the eBay affiliate connection</Link></p>
        <p><Link href="/owner-dashboard/revenue">Earnings and payouts</Link></p>
        <p><Link href="/owner-dashboard/ebay">Connect eBay for owner research</Link></p>
      </nav>
    </main>
  );
}
