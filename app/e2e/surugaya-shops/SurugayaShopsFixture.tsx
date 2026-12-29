"use client";

import dynamic from "next/dynamic";

// The dashboard renders a view only in the browser, after UrlStateSync has
// applied the URL (page.tsx renders nothing until then), so the view reads its
// ?shop= and remembered settings on first render. Loading it client-only here
// keeps the fixture to that same contract.
const SurugayaShopsView = dynamic(() => import("@/app/dashboard/SurugayaShopsView"), { ssr: false });

export function SurugayaShopsFixture() {
  return <SurugayaShopsView />;
}
