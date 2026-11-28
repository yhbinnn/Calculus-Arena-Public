import { itemLabels, type ItemType } from "./rules";
import type { TimeSnapshot } from "./types";
export type SoundCue =
  | "acquired"
  | "used"
  | "blocked"
  | "reflected"
  | "correct"
  | "incorrect"
  | "lead"
  | "final";
export type BattleNotice = {
  id: string;
  title: string;
  detail: string;
  at: number;
  priority: number;
  tone: "electric" | "warning" | "victory" | "reflect";
  sound?: SoundCue;
  item?: ItemType;
  own?: boolean;
  banner?: boolean;
  milestone?: boolean;
};
type BattleEvent = NonNullable<TimeSnapshot["events"]>[number];
export function eventNotice(
  e: BattleEvent,
  playerId: string,
): BattleNotice | null {
  if (e.item_kind === "freeze") return null;
  const own = e.actor === playerId,
    target = e.target === playerId;
  const name = e.item_kind ? itemLabels[e.item_kind] : "ITEM";
  const common = {
    id: e.id,
    at: Date.parse(e.at),
    item: e.item_kind ?? undefined,
    own,
    banner: true,
  };
  switch (e.kind) {
    case "item_acquired":
      return {
        ...common,
        title: own ? "ITEM RECEIVED!" : "OPPONENT ACQUIRED AN ITEM",
        detail: own ? `${name} added to inventory` : "Stay ready for their next move",
        banner: own,
        priority: own ? 3 : 1,
        tone: "electric",
        sound: own ? "acquired" : undefined,
      };
    case "item_used":
      if (e.item_kind === "blackout" || e.item_kind === "shuffle") {
        if (!own && !target) return null;
        return {
          ...common,
          title: `${name} ${own ? "HIT" : "INCOMING"}!`,
          detail: e.item_kind === "blackout"
            ? own ? "Opponent’s screen hidden for 5.5 seconds" : "Screen hidden for 5.5 seconds"
            : own ? "Opponent’s choices reordered" : "Answer choices reordered",
          priority: 8,
          tone: own ? "victory" : "warning",
          sound: "used",
        };
      }
      return {
        ...common,
        title: e.item_kind === "shield"
          ? own ? "SHIELD ACTIVATED!" : "OPPONENT SHIELD ACTIVE"
          : e.item_kind === "double_points" && own
            ? "DOUBLE POINTS ACTIVE!"
            : `${own ? "YOU" : "OPPONENT"} USED ${name}`,
        detail: e.item_kind === "shield"
          ? own ? "20-second Shield is ready" : "Your opponent is protected"
          : e.item_kind === "fifty_fifty"
            ? "Two wrong answers removed"
            : e.item_kind === "double_points"
              ? "Your next answer uses the boost"
              : e.item_kind === "reflect" ? "Next attack returns to its sender" : "Item activated",
        banner: own || e.item_kind === "shield",
        priority: e.item_kind === "shield" || e.item_kind === "double_points" ? 6 : 4,
        tone: e.item_kind === "shield" ? "reflect" : "electric",
        sound: "used",
      };
    case "shield_blocked":
      return {
        ...common,
        title: "ATTACK BLOCKED!",
        detail: target
          ? `Your Shield absorbed ${name}`
          : `Opponent’s Shield absorbed ${name}`,
        priority: 9,
        tone: "reflect",
        sound: "blocked",
      };
    case "attack_reflected":
      return {
        ...common,
        title: own ? "REFLECTED!" : "ATTACK RETURNED!",
        detail: own
          ? `${name} → original attacker`
          : `${name} → YOU · original attacker`,
        priority: 9,
        tone: "reflect",
        sound: "reflected",
      };
    case "attack_absorbed":
      return {
        ...common,
        title: target ? "PROTECTED!" : "REFLECTED ATTACK ABSORBED",
        detail: target
          ? "Your immunity stopped the returned attack"
          : "Opponent immunity stopped the return",
        priority: 8,
        tone: "victory",
        sound: "blocked",
      };
    default:
      return null;
  }
}
/** A blocked activation emits both events. Match their item ID or, for the
 * recipient whose IDs are private, the adjacent sequence in the same request. */
function isPairedActivation(event: BattleEvent, events: BattleEvent[]) {
  const pairedKind = event.kind === "item_acquired" && event.item_kind === "shield"
    ? "item_used"
    : event.kind === "item_used" && (event.item_kind === "blackout" || event.item_kind === "shuffle")
      ? "shield_blocked"
      : null;
  return pairedKind !== null && events.some((peer) =>
    peer.kind === pairedKind && peer.actor === event.actor && peer.target === event.target &&
    (peer.item_kind === event.item_kind || event.kind === "item_acquired") &&
    (event.item_id ? peer.item_id === event.item_id :
      event.sequence !== undefined ? peer.sequence === event.sequence + (pairedKind === "item_used" ? 1 : -1) :
      peer.at === event.at));
}

export const battleNoticeDuration = 1800;
export const streakMilestones = [3, 5, 10];
type Banner = { notice: BattleNotice; until: number };
export function advanceBanners(
  current: Banner | null,
  pending: BattleNotice[],
  additions: BattleNotice[],
  now: number,
) {
  const queue = additions.some((notice) => notice.banner)
    ? [...pending, ...additions.filter((notice) => notice.banner)]
      .sort((a, b) => b.priority - a.priority || a.at - b.at)
    : pending;
  if (current && now < current.until) return { banner: current, pending: queue };
  const notice = queue[0];
  return {
    banner: notice ? { notice, until: now + battleNoticeDuration } : null,
    pending: notice ? queue.slice(1) : queue,
  };
}
export function shieldRemainingMs(snapshot: TimeSnapshot, now: number) {
  if (snapshot.match?.status !== "active" || !snapshot.own?.shield || now >= Date.parse(snapshot.match.ends_at ?? "")) return 0;
  return Math.max(0, Date.parse(snapshot.own.shield_until ?? "") - now) || 0;
}
export function isBlackoutActive(snapshot: TimeSnapshot, now: number) {
  return (
    snapshot.match?.status === "active" && now < Date.parse(snapshot.match.ends_at ?? "") &&
    (Date.parse(snapshot.own?.blackout_until ?? "") > now || (snapshot.own?.effect?.kind === "blackout" && Date.parse(snapshot.own.effect.until) > now))
  );
}
export type FeedbackState = {
  match: string | null;
  seen: string[];
  lead: number | null;
  final: boolean;
  streak: number;
  feedback: string | null;
  notices: BattleNotice[];
  banner: Banner | null;
  pending: BattleNotice[];
};
export const emptyFeedback: FeedbackState = {
  match: null,
  seen: [],
  lead: null,
  final: false,
  streak: 0,
  feedback: null,
  notices: [],
  banner: null,
  pending: [],
};
/** Presentation only. Server event IDs prevent polling/reconnect replay; no game command is emitted. */
export function advanceFeedback(
  previous: FeedbackState,
  snapshot: TimeSnapshot,
  playerId: string,
  now: number,
): FeedbackState {
  const match = snapshot.match,
    me = snapshot.players.find((p) => p.user_id === playerId),
    peer = snapshot.players.find((p) => p.user_id !== playerId);
  if (!match) return previous.match ? emptyFeedback : previous;
  const lead = me && peer ? Math.sign(me.score - peer.score) : null;
  const final =
    match.status === "active" &&
    Date.parse(match.ends_at ?? "") - now <= 30000 &&
    Date.parse(match.ends_at ?? "") > now;
  const events = snapshot.events ?? [],
    streak = me?.streak ?? snapshot.own?.streak ?? 0,
    feedback = snapshot.feedback?.id ?? null;
  const isNewMatch = previous.match !== match.id;
  const additions: BattleNotice[] = [];
  const seenEvents = isNewMatch ? [] : previous.seen;
  for (const event of events) {
    const age = now - Date.parse(event.at);
    if (!seenEvents.includes(event.id) && age >= 0 &&
      age < (isNewMatch ? battleNoticeDuration : 8000) &&
      !isPairedActivation(event, events)) {
      const notice = eventNotice(event, playerId);
      if (notice) additions.push(notice);
    }
  }
  if (isNewMatch) {
    return {
      match: match.id,
      seen: events.map((e) => e.id),
      lead,
      final,
      streak,
      feedback,
      notices: additions,
      ...advanceBanners(null, [], additions, now),
    };
  }
  if (match.status === "active") {
    if (lead !== null && previous.lead !== null && lead !== previous.lead)
      additions.push({
        id: `lead:${match.revision}`,
        title:
          lead > 0
            ? "YOU TAKE THE LEAD!"
            : lead < 0
              ? "OPPONENT TAKES THE LEAD!"
              : "NECK AND NECK!",
        detail: "Every answer counts",
        at: now,
        priority: 5,
        tone: lead < 0 ? "warning" : "electric",
        sound: "lead",
      });
    if (final && !previous.final)
      additions.push({
        id: `final:${match.id}`,
        title: "FINAL 30 SECONDS",
        detail: "Stay sharp. Finish strong.",
        at: now,
        priority: 7,
        tone: "warning",
        sound: "final",
      });
    if (streak > previous.streak && streakMilestones.includes(streak))
      additions.push({
        id: `streak:${match.revision}:${streak}`,
        title: `${streak} ANSWER STREAK!`,
        detail: `${(me?.streak_multiplier ?? 1).toFixed(1)}× points`,
        banner: true,
        milestone: true,
        at: now,
        priority: 5,
        tone: "victory",
        sound: "correct",
      });
  }
  if (
    feedback &&
    feedback !== previous.feedback &&
    snapshot.feedback &&
    now - Date.parse(snapshot.feedback.at) < 4000
  )
    additions.push({
      id: `answer:${feedback}`,
      title:
        (snapshot.feedback.correct ? "CORRECT" : "INCORRECT") +
        (snapshot.feedback.awarded_points === undefined
          ? ""
          : ` · +${snapshot.feedback.awarded_points}`),
      detail: "",
      at: Date.parse(snapshot.feedback.at),
      priority: 2,
      tone: snapshot.feedback.correct ? "victory" : "warning",
      sound: snapshot.feedback.correct ? "correct" : "incorrect",
    });
  const notices = [...previous.notices, ...additions]
    .filter((n) => now - n.at < 15000)
    .slice(-16);
  const seen = [
    ...new Set([...previous.seen, ...events.map((e) => e.id)]),
  ].slice(-128);
  const display = advanceBanners(previous.banner, previous.pending, additions, now);
  if (
    display.banner === previous.banner &&
    display.pending === previous.pending &&
    !additions.length &&
    lead === previous.lead &&
    final === previous.final &&
    streak === previous.streak &&
    feedback === previous.feedback &&
    seen.join() === previous.seen.join() &&
    notices.length === previous.notices.length
  )
    return previous;
  return { match: match.id, seen, lead, final, streak, feedback, notices, ...display };
}
export function prominentNotice(notices: BattleNotice[], now: number) {
  return notices
    .filter((n) => now - n.at < 3000 && n.priority > 2)
    .sort((a, b) => b.priority - a.priority || b.at - a.at)[0];
}
