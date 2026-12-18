"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useTrips } from "./TripContext";
import { useBuyList } from "./BuyListContext";

// The Lots and Shipments pages link to each other: a shipment's lot, a
// conflict's lot, a lot's shipment. Their own selection is a leaf URL param
// (?lot=, ?shipment=) that UrlStateSync drops when the view changes, so the
// target crosses the view change here instead, the way
// ReviewQueueNavigationContext carries a review-queue filter: the opening
// view sets it, the target view consumes it once and writes its own param.
export const LOTS_SENTINEL = -27;
export const SHIPMENTS_SENTINEL = -28;

export type SourcingTargetKind = "lot" | "shipment";
export interface SourcingTarget { kind: SourcingTargetKind; id: number }

interface SourcingNavigationValue {
  target: SourcingTarget | null;
  openLot: (lotId: number) => void;
  openShipment: (shipmentId: number) => void;
  /** Takes the pending target of this kind, if any, and clears it. */
  consumeTarget: (kind: SourcingTargetKind) => number | null;
}

const SourcingNavigationContext = createContext<SourcingNavigationValue | null>(null);

export function SourcingNavigationProvider({ children }: { children: React.ReactNode }) {
  const { setActiveTripId } = useTrips();
  const { setActiveBuylistId } = useBuyList();
  const [target, setTarget] = useState<SourcingTarget | null>(null);
  const open = useCallback((next: SourcingTarget) => {
    setTarget(next);
    setActiveBuylistId(null);
    setActiveTripId(next.kind === "lot" ? LOTS_SENTINEL : SHIPMENTS_SENTINEL);
  }, [setActiveBuylistId, setActiveTripId]);
  const openLot = useCallback((id: number) => open({ kind: "lot", id }), [open]);
  const openShipment = useCallback((id: number) => open({ kind: "shipment", id }), [open]);
  const consumeTarget = useCallback((kind: SourcingTargetKind) => {
    if (!target || target.kind !== kind) return null;
    setTarget(null);
    return target.id;
  }, [target]);
  const value = useMemo(
    () => ({ target, openLot, openShipment, consumeTarget }),
    [target, openLot, openShipment, consumeTarget],
  );
  return <SourcingNavigationContext value={value}>{children}</SourcingNavigationContext>;
}

export function useSourcingNavigation() {
  const value = useContext(SourcingNavigationContext);
  if (!value) throw new Error("useSourcingNavigation must be used within SourcingNavigationProvider");
  return value;
}

/**
 * For components that also render outside the dashboard (the lot workspace
 * in a browser fixture or a unit test): null there, so a link to another page
 * renders as plain text instead of throwing.
 */
export function useOptionalSourcingNavigation(): SourcingNavigationValue | null {
  return useContext(SourcingNavigationContext);
}
