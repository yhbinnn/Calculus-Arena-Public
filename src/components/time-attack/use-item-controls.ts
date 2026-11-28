"use client";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { TimeSnapshot } from "@/features/time-attack/types";
import { itemDisabledReason, itemHotkeySlot, playableInventory } from "./item-controls";

type ItemControls = {
  snapshot: TimeSnapshot;
  now: number;
  busy: boolean;
  blocked: boolean;
  onUse: (id: string) => void;
  trayRef: RefObject<HTMLElement | null>;
};

export function useItemControls(options: ItemControls) {
  const latest = useRef(options);
  const requested = useRef(new Set<string>());
  // Update after every commit, before keyboard events can observe new UI.
  useLayoutEffect(() => {
    if (latest.current.snapshot.match?.id !== options.snapshot.match?.id ||
        latest.current.snapshot.match?.revision !== options.snapshot.match?.revision ||
        (latest.current.busy && !options.busy)) requested.current.clear();
    latest.current = options;
  });

  const activateItem = useCallback((slot: number, expectedItemId?: string) => {
    const { snapshot, now, busy, blocked, onUse, trayRef } = latest.current;
    if (
      (slot !== 0 && slot !== 1) ||
      !trayRef.current ||
      trayRef.current.closest('[inert],[aria-hidden="true"]') ||
      blocked ||
      snapshot.match?.mode !== "items" ||
      itemDisabledReason(snapshot, now, slot, busy)
    )
      return false;
    const id = playableInventory(snapshot)[slot]!.id;
    // A delayed click must not target the next item after inventory compaction.
    if ((expectedItemId !== undefined && expectedItemId !== id) || requested.current.has(id))
      return false;
    requested.current.add(id);
    onUse(id);
    return true;
  }, []);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const root = latest.current.trayRef.current;
      const target = event.target;
      if (!root || !(target instanceof Element)) return;
      const arena = root.closest('[role="dialog"]');
      // The arena itself is a modal. Only a different/nested modal blocks it.
      // Radix can return focus to body while closing a modal or replacing a
      // question; global gameplay keys must resume there without an extra click.
      if (
        arena &&
        target.closest('[role="dialog"],[role="alertdialog"]') !== arena &&
        target !== root.ownerDocument.body
      )
        return;
      const editing = !!target.closest(
        'input:not([type="radio"]),textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"]',
      );
      const slot = itemHotkeySlot(event, editing, event.code);
      if (slot !== null && activateItem(slot)) event.preventDefault();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [activateItem]);

  return activateItem;
}
