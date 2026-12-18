"use client";

import { useEffect } from "react";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { LanguageProvider } from "@/app/dashboard/LanguageContext";
import { BuyListProvider } from "@/app/dashboard/BuyListContext";
import { TripProvider, useTrips } from "@/app/dashboard/TripContext";
import { LotPickerProvider } from "@/app/dashboard/LotPickerContext";
import {
  LOTS_SENTINEL, SHIPMENTS_SENTINEL, SourcingNavigationProvider,
} from "@/app/dashboard/SourcingNavigationContext";
import LotsView from "@/app/dashboard/LotsView";
import ShipmentsView from "@/app/dashboard/shipments/ShipmentsView";
import { DASHBOARD_MAIN_CLASS } from "@/app/dashboard/shell-layout";

// The two pages swap the way the dashboard swaps them (activeTripId), so a
// link from one to the other works here too. ?page=lots or ?page=shipments
// picks the first.
function Pages() {
  const { activeTripId, setActiveTripId } = useTrips();
  useEffect(() => {
    const first = new URLSearchParams(window.location.search).get("page");
    setActiveTripId(first === "shipments" ? SHIPMENTS_SENTINEL : LOTS_SENTINEL);
  }, [setActiveTripId]);
  if (activeTripId === LOTS_SENTINEL) return <LotsView key="lots" />;
  if (activeTripId === SHIPMENTS_SENTINEL) return <ShipmentsView key="shipments" />;
  return null;
}

export default function SourcingFixture() {
  return (
    <LanguageProvider>
      <BuyListProvider>
        <TripProvider>
          <SourcingNavigationProvider>
            <LotPickerProvider>
              <SidebarProvider>
                <Sidebar>
                  <SidebarContent />
                </Sidebar>
                <SidebarInset>
                  <main className={DASHBOARD_MAIN_CLASS}>
                    <Pages />
                  </main>
                </SidebarInset>
              </SidebarProvider>
            </LotPickerProvider>
          </SourcingNavigationProvider>
        </TripProvider>
      </BuyListProvider>
    </LanguageProvider>
  );
}
