"use client";

import { useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { useSupabaseQuery } from "../use-query";
import type { Partner, StockPlace } from "./shipment-model";

// Stock places (home, each partner's place, shops we ship to) and partners.
// Both are reference tables a person adds to by hand, a handful of rows, so a
// single read each is complete. Shared through the SWR cache by key, so the
// lot dialog, the Lots page and the Shipments page read them once.
export const STOCK_PLACES_KEY = "stock-places";

export interface StockPlaces {
  places: StockPlace[];
  partners: Partner[];
}

export async function fetchStockPlaces(): Promise<StockPlaces> {
  const supabase = createClient();
  const [places, partners] = await Promise.all([
    supabase.from("stock_places").select("place_id, kind, partner_id, name, region, active").order("place_id"),
    supabase.from("partners").select("partner_id, name, region, customer_id, active, notes").order("partner_id"),
  ]);
  if (places.error) throw places.error;
  if (partners.error) throw partners.error;
  return {
    places: ((places.data ?? []) as StockPlace[]).map((p) => ({ ...p, place_id: Number(p.place_id) })),
    partners: ((partners.data ?? []) as Partner[]).map((p) => ({ ...p, partner_id: Number(p.partner_id) })),
  };
}

const NO_PLACES: StockPlace[] = [];
const NO_PARTNERS: Partner[] = [];

export function useStockPlaces() {
  const query = useSupabaseQuery<StockPlaces>(STOCK_PLACES_KEY, fetchStockPlaces);
  // Stable until the data changes: callers put these in effect and memo
  // dependencies, and a fresh [] each render re-ran them every render.
  const places = query.data?.places ?? NO_PLACES;
  const partners = query.data?.partners ?? NO_PARTNERS;
  const home = useMemo(() => places.find((p) => p.kind === "home") ?? null, [places]);
  return {
    places,
    partners,
    home,
    error: query.error,
    isLoading: query.isLoading,
    refresh: query.retry,
  };
}

/** Places a lot can start at besides home: partners' and shops' places, active ones only. */
export function originPlaces(places: StockPlace[]): StockPlace[] {
  return places.filter((p) => p.kind !== "home" && p.active);
}

export function placeName(places: StockPlace[], placeId: number | null | undefined): string | null {
  if (placeId == null) return null;
  return places.find((p) => p.place_id === placeId)?.name ?? null;
}
