import { notFound } from "next/navigation";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import { TripProvider } from "@/app/dashboard/TripContext";
import TripsOverview from "@/app/dashboard/TripsOverview";
import SalesView from "@/app/dashboard/SalesView";
import InventoryEconomics from "@/app/dashboard/InventoryEconomics";
import InventoryView from "@/app/dashboard/InventoryView";
import SalesTab from "@/app/dashboard/trip/SalesTab";
import PnlTab from "@/app/dashboard/trip/PnlTab";
import LotManager from "@/app/dashboard/trip/LotManager";
import { LotPickerProvider } from "@/app/dashboard/LotPickerContext";
import CardDetailSection from "./CardDetailSection";
import { DASHBOARD_MAIN_CLASS } from "@/app/dashboard/shell-layout";

export const dynamic = "force-dynamic";

// A controlled render of the screens that show purchase cost, overhead share
// and real profit (backend #3464, docs/real_profit.md) for browser checks: the
// trips overview, All sales, Inventory economics, Inventory, the trip Sales
// tab, the trip P&L, the lot lines and the card detail. Real profit counts
// only sales made for dollars; the cards sold in Japan show apart (#3473). Their
// PostgREST reads are answered by scripts/e2e/real-profit-fixture.mjs from
// fixture-data.json, whose trips, cards and amounts are all made up.
// Development only, behind the flag every e2e fixture uses.
export default function RealProfitFixturePage() {
  if (process.env.NODE_ENV === "production" || process.env.E2E_FIXTURES_ENABLED !== "1") {
    notFound();
  }
  return (
    <LanguageProvider>
      <TripProvider>
        <SidebarProvider>
          <Sidebar>
            <SidebarContent />
          </Sidebar>
          <SidebarInset>
            <main className={DASHBOARD_MAIN_CLASS}>
              <section data-testid="fixture-trips-overview"><TripsOverview /></section>
              <section data-testid="fixture-sales"><SalesView /></section>
              <section data-testid="fixture-economics"><InventoryEconomics /></section>
              <section data-testid="fixture-inventory"><InventoryView /></section>
              <section data-testid="fixture-trip-sales"><SalesTab tripId={901} /></section>
              <section data-testid="fixture-trip-pnl"><PnlTab tripId={901} /></section>
              <section data-testid="fixture-lots"><LotPickerProvider><LotManager tripId={901} leg="import" /></LotPickerProvider></section>
              <section data-testid="fixture-card-detail"><CardDetailSection /></section>
            </main>
          </SidebarInset>
        </SidebarProvider>
      </TripProvider>
    </LanguageProvider>
  );
}
