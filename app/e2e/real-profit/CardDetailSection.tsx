"use client";

import { useState } from "react";
import CardDetailModal from "@/app/dashboard/CardDetailModal";
import { GameProvider } from "@/app/dashboard/GameContext";
import { CurrencyProvider } from "@/app/dashboard/CurrencyContext";
import { BuyListProvider } from "@/app/dashboard/BuyListContext";
import { LotPickerProvider } from "@/app/dashboard/LotPickerContext";
import { ExitBasisProvider } from "@/app/dashboard/ExitBasisContext";
import type { CardRowData } from "@/app/dashboard/use-card-data";
import { Button } from "@/components/ui/button";

// The card detail for the fixture's first card, behind a button so the check
// opens it the way the operator does.
const card: CardRowData = {
  key: "101",
  card: { card_id: "101", regional_name: "Fixture Card One", english_name: "Fixture Card One", set_code: "FX1", card_number: "001", misc_info: null, image_url: null, language: "jp" },
  prices: { highestBuy: null, lowestSell: null },
  roi: null,
};

export default function CardDetailSection() {
  const [open, setOpen] = useState(false);
  return (
    <GameProvider><CurrencyProvider><BuyListProvider><LotPickerProvider><ExitBasisProvider>
      <Button className="min-h-11" onClick={() => setOpen(true)}>Open Fixture Card One</Button>
      <CardDetailModal card={card} open={open} onClose={() => setOpen(false)} />
    </ExitBasisProvider></LotPickerProvider></BuyListProvider></CurrencyProvider></GameProvider>
  );
}
