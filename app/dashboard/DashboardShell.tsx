"use client";

import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GameProvider, useGame } from "./GameContext";
import { HeaderProvider, useHeader } from "./HeaderContext";
import { LanguageProvider } from "./LanguageContext";
import { CurrencyProvider } from "./CurrencyContext";
import { BuyListProvider, useBuyList } from "./BuyListContext";
import { TripProvider, useTrips } from "./TripContext";
import { LotPickerProvider } from "./LotPickerContext";
import { ReviewQueueNavigationProvider } from "./ReviewQueueNavigationContext";
import { SourcingNavigationProvider } from "./SourcingNavigationContext";
import { ExitBasisProvider } from "./ExitBasisContext";
import UrlStateSync from "./UrlStateSync";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { AppSidebar } from "./AppSidebar";
import { viewBySentinel } from "./views";
import UpcomingEventsStrip from "./UpcomingEventsStrip";
import SourceStalenessBadge from "./SourceStalenessBadge";
import { DASHBOARD_MAIN_CLASS } from "./shell-layout";

interface DashboardShellProps {
  user: { email: string; name?: string };
  children: React.ReactNode;
}

function DashboardHeader() {
  const { activeGame } = useGame();
  const { headerActions } = useHeader();
  const { activeBuylistId, buylists } = useBuyList();
  const { activeTripId, trips } = useTrips();
  const { t } = useTranslation();

  const activeTrip = activeTripId
    ? trips.find((tr) => tr.trip_id === activeTripId)
    : null;
  const activeBuylist = activeBuylistId
    ? buylists.find((b) => b.buylist_id === activeBuylistId)
    : null;
  const viewTitleKey = activeTripId != null ? viewBySentinel.get(activeTripId)?.titleKey : undefined;
  const title = viewTitleKey
    ? t(viewTitleKey)
    : activeTrip?.name ?? activeBuylist?.name ?? t(`game.${activeGame}` as TranslationKey);
  const description = activeBuylist?.description;

  return (
    <header className="flex h-12 items-center border-b pl-5 pr-6">
      <SidebarTrigger />
      {description ? (
        <Tooltip>
          <TooltipTrigger render={<h1 className="ml-2 text-lg font-semibold cursor-default" />}>
            {title}
          </TooltipTrigger>
          <TooltipContent>{description}</TooltipContent>
        </Tooltip>
      ) : (
        <h1 className="ml-2 text-lg font-semibold">{title}</h1>
      )}
      <div className="ml-4 min-w-0 flex-1"><UpcomingEventsStrip /></div>
      <SourceStalenessBadge />
      {headerActions && (
        <div className="ml-3 flex items-center gap-2">{headerActions}</div>
      )}
    </header>
  );
}

export function DashboardShell({ user, children }: DashboardShellProps) {
  return (
    <LanguageProvider>
      <CurrencyProvider>
      <ExitBasisProvider>
      <GameProvider>
        <BuyListProvider>
        <TripProvider>
        <ReviewQueueNavigationProvider>
        <SourcingNavigationProvider>
        <LotPickerProvider>
        <HeaderProvider>
          <UrlStateSync>
          <SidebarProvider>
            <AppSidebar user={user} />
            <SidebarInset>
              <DashboardHeader />
              <main className={DASHBOARD_MAIN_CLASS}>{children}</main>
            </SidebarInset>
          </SidebarProvider>
          </UrlStateSync>
        </HeaderProvider>
        </LotPickerProvider>
        </SourcingNavigationProvider>
        </ReviewQueueNavigationProvider>
        </TripProvider>
        </BuyListProvider>
      </GameProvider>
      </ExitBasisProvider>
      </CurrencyProvider>
    </LanguageProvider>
  );
}
