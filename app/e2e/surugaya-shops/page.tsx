import { notFound } from "next/navigation";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import { SurugayaShopsFixture } from "./SurugayaShopsFixture";
import { DASHBOARD_MAIN_CLASS } from "@/app/dashboard/shell-layout";

export const dynamic = "force-dynamic";

// A controlled render of the Suruga-ya shops view (backend #3642) for browser
// checks. Its RPCs are answered by scripts/e2e/surugaya-shops-fixture.mjs from
// fixture-data.json, whose shops, cards, prices and fees are all made up. The
// view sits where the dashboard puts it: beside the real sidebar, inside the
// shell's main pane. Development only, behind the flag every e2e fixture uses.
export default function SurugayaShopsFixturePage() {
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
            <SurugayaShopsFixture />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </LanguageProvider>
  );
}
