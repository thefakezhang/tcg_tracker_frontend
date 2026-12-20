import { notFound } from "next/navigation";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import BusinessHealthSection from "@/app/dashboard/BusinessHealthSection";
import { DASHBOARD_MAIN_CLASS } from "@/app/dashboard/shell-layout";

export const dynamic = "force-dynamic";

// A controlled render of Finances -> Business Health (backend #3412) for
// browser checks. Its PostgREST reads are answered by
// scripts/e2e/business-health-fixture.mjs from fixture-data.json, whose trips,
// amounts and dates are all made up. The section sits where the dashboard puts
// it: beside the real sidebar, which is docked from the md width up and a
// closed sheet below it, inside the shell's main pane (DASHBOARD_MAIN_CLASS).
// Development only, behind the flag every e2e fixture uses.
export default function BusinessHealthFixturePage() {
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
            <BusinessHealthSection />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </LanguageProvider>
  );
}
