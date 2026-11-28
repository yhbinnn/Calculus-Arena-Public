import type { TimeSnapshot } from "@/features/time-attack/types";
export function playableInventory(snapshot: TimeSnapshot) {
  return (snapshot.own?.inventory ?? []).filter((item) => item.kind !== "freeze" && item.kind !== "shield");
}
export function itemDisabledReason(
  snapshot: TimeSnapshot,
  now: number,
  slot: number,
  busy: boolean,
) {
  const item = playableInventory(snapshot)[slot];
  if (!item) return "Empty slot";
  if (busy) return "Command pending";
  if (
    snapshot.match?.status !== "active" ||
    now >= Date.parse(snapshot.match.ends_at ?? "")
  )
    return "Match is not active";
  if (
    item.kind === "blackout" &&
    Date.parse(snapshot.opponent_status?.protected_until ?? "") > now
  )
    return "Opponent protected";
  if (item.kind === "reflect") return "Reflect retired";
  if (item.kind === "double_points" && snapshot.own?.double_points) return "Double Points already active";
  if (item.kind === "fifty_fifty" && snapshot.question?.fifty_used)
    return "Already used on this question";
  return "";
}
export function itemHotkeySlot(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "repeat"
    | "altKey"
    | "ctrlKey"
    | "metaKey"
    | "isComposing"
    | "defaultPrevented"
  >,
  editing: boolean,
  code?: string,
): 0 | 1 | null {
  if (
    editing ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.defaultPrevented
  )
    return null;
  // Game shortcuts follow the physical keys even with a Korean/other IME.
  // Composition still belongs to the editor whenever `editing` is true.
  if (code === "KeyQ") return 0;
  if (code === "KeyE") return 1;
  if (event.isComposing || (code && code !== "Unidentified")) return null;
  return event.key.toLowerCase() === "q"
    ? 0
    : event.key.toLowerCase() === "e"
      ? 1
      : null;
}
