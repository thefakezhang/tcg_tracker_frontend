import { notFound } from "next/navigation";
import SourcingFixture from "./SourcingFixture";

export const dynamic = "force-dynamic";

// A controlled render of the Lots and Shipments pages (dual-mode sourcing
// phase 1, backend #3341) for browser checks. Every PostgREST read and RPC is
// answered by scripts/e2e/sourcing-fixture.mjs from made-up places, lots,
// cards, shipments and costs. Development only, behind the flag every e2e
// fixture uses.
export default function SourcingFixturePage() {
  if (process.env.NODE_ENV === "production" || process.env.E2E_FIXTURES_ENABLED !== "1") {
    notFound();
  }
  return <SourcingFixture />;
}
