import { notFound } from "next/navigation";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import { MercariCrackPlaysFixture } from "./MercariCrackPlaysFixture";

export const dynamic = "force-dynamic";

// A controlled render of the Mercari leads tab's other graders' slabs, valued
// as if cracked and sold raw (backend 000721, tcg_tracker #3313), for browser
// screenshots, with fixed leads in place of the cloud read. Development only,
// behind the flag every e2e fixture uses.
export default function MercariCrackPlaysFixturePage() {
  if (process.env.NODE_ENV === "production" || process.env.E2E_FIXTURES_ENABLED !== "1") {
    notFound();
  }
  return (
    <LanguageProvider>
      <MercariCrackPlaysFixture />
    </LanguageProvider>
  );
}
