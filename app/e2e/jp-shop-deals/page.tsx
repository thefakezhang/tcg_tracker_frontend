import { notFound } from "next/navigation";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import JapanShopDealsView from "@/app/dashboard/JapanShopDealsView";
import { DASHBOARD_MAIN_CLASS } from "@/app/dashboard/shell-layout";

export const dynamic = "force-dynamic";

// A controlled render of the Japan shop deals view (backend #3200; rules
// trip6-v3, backend #3272) for browser checks. The view's PostgREST reads are
// answered by scripts/e2e/jp-shop-deals-fixture.mjs from fixture-data.json,
// whose cards, prices and counts are all made up:
// - v2: a trip6-v2 build, answered as the database does before migration
//   000720, which refuses every newer column.
// - v3: a trip6-v3 build with one line per Card Kingdom statement, the widest
//   content a phone row can hold, and one hold per reason.
// The view sits where the dashboard puts it: beside the real sidebar, which
// is docked from the md width up and is a closed sheet below it, inside the
// shell's main pane (DASHBOARD_MAIN_CLASS). Development only, behind the flag
// every e2e fixture uses.
export default function JapanShopDealsFixturePage() {
  if (process.env.NODE_ENV === "production" || process.env.E2E_FIXTURES_ENABLED !== "1") {
    notFound();
  }
  return (
    <LanguageProvider>
      <SidebarProvider>
        <Sidebar>
          <SidebarContent />
        </Sidebar>
        <SidebarInset>
          <main className={DASHBOARD_MAIN_CLASS}>
            <JapanShopDealsView />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </LanguageProvider>
  );
}
