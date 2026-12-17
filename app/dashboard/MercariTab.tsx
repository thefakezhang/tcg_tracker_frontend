"use client";

import { useEffect } from "react";

import {
  MercariFreshnessAlert,
  MercariFreshnessLine,
  useMercariFreshness,
  type MercariFreshnessLoader,
} from "./MercariFreshness";
import MercariLeadsView, { type MercariLeadActor, type MercariLeadsLoader } from "./MercariLeadsView";
import { writeUrlParam } from "./url-params";

// The param that chose between the tab's two feeds until 2026-12-16.
const RETIRED_FEED_PARAM = "feed";

// The Mercari view (slug `mercari`) is the Leads feed, the title-first leads
// of mercari_leads_v, with how fresh the feed is: a line beside the feed's
// title, and a banner above it when the laptop's chain has stopped delivering
// (tcg_tracker #3248).
//
// Until 2026-12-16 a Leads | Verified switch sat here, and ?feed=verified
// opened the photo-checked deal publication. That feed never published a row
// and the photo-checked leads do its job, so the tab dropped it
// (docs/mercari_leads_tab.md). A saved link that still carries the param
// lands on Leads, and the param is taken out of the address.
export default function MercariTab({
  leadsLoader,
  leadsActor,
  freshnessLoader,
}: {
  leadsLoader?: MercariLeadsLoader;
  leadsActor?: MercariLeadActor;
  freshnessLoader?: MercariFreshnessLoader;
}) {
  const freshness = useMercariFreshness(freshnessLoader);

  useEffect(() => {
    writeUrlParam(RETIRED_FEED_PARAM, null);
  }, []);

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-4">
      <MercariFreshnessAlert reading={freshness} />
      <MercariLeadsView
        loader={leadsLoader}
        actor={leadsActor}
        headerAside={<MercariFreshnessLine reading={freshness} />}
      />
    </div>
  );
}
