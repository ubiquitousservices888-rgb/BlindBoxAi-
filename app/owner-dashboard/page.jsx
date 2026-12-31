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
      <h1>Notifications & affiliate activity</h1>
      <DashboardClient />
      <p><Link href="/owner-dashboard/epn-check" style={{ fontWeight: 800 }}>TEST LIVE EBAY AFFILIATE CONNECTION →</Link></p>
      <p><Link href="/owner-dashboard/revenue">Open the daily earnings & payout dashboard →</Link></p>
      <p><Link href="/owner-dashboard/ebay">Connect eBay for owner-only research →</Link></p>
    </main>
  );
}
