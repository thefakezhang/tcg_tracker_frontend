import { notFound } from "next/navigation";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import { MercariFreshnessFixture } from "./MercariFreshnessFixture";

export const dynamic = "force-dynamic";

// A controlled render of the Mercari tab, which is the Leads feed with its
// freshness line and stopped-chain banner (tcg_tracker #3248), for browser
// screenshots, with a fixed freshness answer per ?state= in place of the cloud
// read. Development only, behind the flag every e2e fixture uses.
export default function MercariFreshnessFixturePage() {
  if (process.env.NODE_ENV === "production" || process.env.E2E_FIXTURES_ENABLED !== "1") {
    notFound();
  }
  return (
    <LanguageProvider>
      <MercariFreshnessFixture />
    </LanguageProvider>
  );
}
