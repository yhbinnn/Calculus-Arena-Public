"use client";
import { Radio } from "lucide-react";
import {
  eventNotice,
  type BattleNotice,
} from "@/features/time-attack/feedback";
import type { TimeSnapshot } from "@/features/time-attack/types";
/** Bounded feed; the battle screen gives notifications their own layout row. */
export function BattleNotices({
  snapshot,
  playerId,
  notices,
  now,
}: {
  snapshot: TimeSnapshot;
  playerId: string;
  notices: BattleNotice[];
  now: number;
}) {
  const events = (snapshot.events ?? [])
    .map((e) => eventNotice(e, playerId))
    .filter((n): n is BattleNotice => !!n);
  const feed = [
    ...events,
    ...notices.filter(
      (n) => !events.some((e) => e.id === n.id) && n.priority > 2,
    ),
  ]
    .filter((n) => now - n.at >= 0 && now - n.at < 8000)
    .sort((a, b) => b.at - a.at)
    .slice(0, 3);
  return (
    <aside
      className="combat-killfeed"
      aria-label="Recent battle events"
      aria-live="polite"
      aria-relevant="additions"
    >
      <span className="combat-feed-label">
        <Radio size={11} aria-hidden="true" />
        ARENA FEED
      </span>
      {feed.map((n) => (
        <div className="combat-feed-entry" data-tone={n.tone} key={n.id}>
          <i />
          <span>{n.title}</span>
        </div>
      ))}
      {!feed.length && (
        <span className="combat-feed-idle">AWAITING CONTACT</span>
      )}
    </aside>
  );
}
