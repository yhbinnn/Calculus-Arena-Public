"use client";
import { useEffect, useRef, useState } from "react";
import { CircleDashed, Shield } from "lucide-react";
import { itemLabels, type ItemType } from "@/features/time-attack/rules";
import type { TimeSnapshot } from "@/features/time-attack/types";
import { itemIcons } from "./item-icon";
import { itemDisabledReason, playableInventory } from "./item-controls";
import { useItemControls } from "./use-item-controls";
const help: Record<ItemType, string> = {
  blackout: "Hide the opponent’s entire game screen for 5.5 seconds.",
  freeze: "Retired item.",
  double_points: "Double the next question’s points if correct; consumed on any answer.",
  shuffle: "Scramble opposing choices. Answer identities remain stable.",
  shield: "Automatically blocks attacks for 20 seconds; another Shield refreshes protection.",
  reflect: "Return the next attack. Reflect triggers before Shield.",
  fifty_fifty: "Remove two wrong choices from this question.",
};
export function TimeItemTray({
  snapshot,
  now,
  busy,
  onUse,
  blocked = false,
}: {
  snapshot: TimeSnapshot;
  now: number;
  busy: boolean;
  onUse: (id: string) => void;
  blocked?: boolean;
}) {
  const own = snapshot.own!,
    isItems = snapshot.match?.mode === "items";
  const inventory = playableInventory(snapshot);
  const trayRef = useRef<HTMLElement>(null);
  const activateItem = useItemControls({
    snapshot,
    now,
    busy,
    onUse,
    blocked,
    trayRef,
  });
  const [locations, setLocations] = useState<Record<string, number>>({});
  useEffect(() => {
    const items = playableInventory(snapshot);
    // Acquisition only animates inventory. Manual items never emit use commands here.
    const timer = setTimeout(
      () =>
        setLocations((previous) => {
          if (items.every((item, slot) => previous[item.id] === slot))
            return previous;
          return Object.fromEntries(
            [
              ...Object.entries(previous),
              ...items.map((item, slot) => [item.id, slot] as const),
            ].slice(-20),
          );
        }),
      0,
    );
    return () => clearTimeout(timer);
  }, [snapshot]);
  const protectedNow = Date.parse(own.protected_until ?? "") > now;
  return (
    <footer
      ref={trayRef}
      className="combat-action-hud"
      aria-label="Battle items"
    >
      <div className="combat-slots" aria-label="Item action slots">
        {[0, 1].map((slot) => {
          const item = isItems ? inventory[slot] : undefined,
            Icon = item ? itemIcons[item.kind] : CircleDashed;
          const reason = itemDisabledReason(snapshot, now, slot, busy),
            key = ["Q", "E"][slot]!;
          const acquired =
            item &&
            snapshot.events?.find(
              (e) =>
                e.kind === "item_acquired" &&
                e.item_id === item.id &&
                now - Date.parse(e.at) < 1800,
            );
          return (
            <div key={slot} className="combat-slot-shell">
              <button
                key={item?.id ?? `empty-${slot}`}
                type="button"
                className={`combat-item-slot ${acquired ? "combat-slot-acquired" : ""}`}
                data-item={item?.kind ?? "empty"}
                disabled={blocked || !item || !!reason}
                onClick={() => activateItem(slot, item?.id)}
                aria-label={
                  item
                    ? `${itemLabels[item.kind]} · ${key}${reason ? ` · ${reason}` : ""}`
                    : `Empty slot ${key}`
                }
                aria-keyshortcuts={key}
                title={
                  item
                    ? `${help[item.kind]}${reason ? ` ${reason}` : ""}`
                    : "Empty item slot"
                }
              >
                <kbd>{key}</kbd>
                <span className={acquired ? "combat-item-flight" : ""}>
                  <Icon size={29} aria-hidden="true" />
                </span>
                <strong>
                  {item
                    ? itemLabels[item.kind]
                    : isItems
                      ? "EMPTY"
                      : "OFFLINE"}
                </strong>

              </button>
              {snapshot.events
                ?.filter(
                  (e) =>
                    e.kind === "item_used" &&
                    e.item_id &&
                    locations[e.item_id] === slot &&
                    e.item_kind &&
                    e.item_kind !== "freeze" &&
                    e.item_kind !== "shield" &&
                    now - Date.parse(e.at) < 650,
                )
                .slice(-1)
                .map((e) => {
                  const Used = itemIcons[e.item_kind!];
                  return (
                    <span
                      key={e.id}
                      className="combat-slot-consume"
                      aria-hidden="true"
                    >
                      <Used size={30} />
                    </span>
                  );
                })}
            </div>
          );
        })}
      </div>
      <div className="combat-defense-hud" aria-label="Your defensive states">
        <span className="combat-micro">DEFENSE</span>
        <div>
          <span data-active={own.shield && (!own.shield_until || Date.parse(own.shield_until) > now)}>
            <Shield size={15} />
            SHIELD
          </span>

        </div>
        {own.double_points && <span className="combat-protection">DOUBLE POINTS READY</span>}
        <span className="combat-protection">
          {protectedNow
            ? `IMMUNITY ${Math.max(1, Math.ceil((Date.parse(own.protected_until!) - now) / 1000))}s`
            : own.streak && own.streak >= 3
              ? `${own.streak} CORRECT STREAK`
              : ""}
        </span>
      </div>
    </footer>
  );
}
