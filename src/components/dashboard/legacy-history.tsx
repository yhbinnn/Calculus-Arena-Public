"use client";
import { useState } from "react";
import { RecentBattles } from "@/components/battle/recent-battles";
export function LegacyHistory({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="arena-panel account-section legacy-history"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Legacy Classic archive</summary>
      <p className="account-caption mt-3">
        Historical Classic results and career rating. These are separate from
        current Normal/Item matches.
      </p>
      {open && (
        <div className="mt-6">
          <RecentBattles userId={userId} includeTimeHistory={false} />
        </div>
      )}
    </details>
  );
}
