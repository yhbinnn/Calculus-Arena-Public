import type { RankedResult, SeasonSummary } from "@/features/seasons/types";
import type { RematchRequest } from "@/features/battle/types";
import type { ItemType, rankedBattleSettings } from "./rules";
import type { UnitScope } from "./unit-scope";
/** Normal and old durations remain readable in historical match snapshots. */
export type TimeMode = "normal" | "items";
export type TimeStatus =
  | "waiting"
  | "ready"
  | "countdown"
  | "active"
  | "completed"
  | "cancelled";
export type TimeResultPlayer = {
  user_id: string;
  score: number;
  correct: number;
  attempted: number;
  items_used: number;
  new_achievements?: import("@/features/progression/rules").AchievementId[];
  xp_earned: number;
  xp_before: number;
  total_xp: number;
  level_before: number;
  level_after: number;
};
export type TimeMatch = {
  id: string;
  mode: TimeMode;
  /** Missing/NULL on historical matches means All Units. */
  unit_scope?: Exclude<UnitScope, "all"> | null;
  duration_seconds: 180 | 210 | 300;
  status: TimeStatus;
  created_at: string;
  started_at: string | null;
  ends_at: string | null;
  finalized_at: string | null;
  revision: number;
  result: {
    winner: string | null;
    reason: string;
    /** false exists only on archived pre-unification results. */
    ranked: RankedResult | false;
    players: TimeResultPlayer[];
  } | null;
};
export type TimePlayer = {
  match_id: string;
  user_id: string;
  slot: number;
  ready: boolean;
  is_current: boolean;
  score: number;
  correct: number;
  attempted: number;
  items_used: number;
  streak?: number;
  streak_multiplier?: number;
  nickname?: string;
  hasPhoto?: boolean;
};
export type TimeQuestion = {
  /** Frozen server value; omitted by pre-V2 servers. */
  base_points?: number;
  assets?: import("@/features/question-bank/schema").QuestionAsset[];
  instance_id: string;
  id: string;
  number: number;
  unit: number;
  topic: string;
  difficulty: number;
  target_seconds: number;
  text: string;
  image?: import("@/features/question-bank/schema").QuestionImage;
  issued_at: string;
  fifty_used: boolean;
  choices: (
    | { id: string; text: string; label?: never; disabled?: never }
    | { id: string; text?: never; label: import("@/features/question-bank/schema").ImageAnswerKey; disabled: boolean }
  )[];
};
export type TimeEffect = {
  id: string;
  kind: "blackout" | "shuffle";
  question_instance_id: string;
  until: string;
};
export type TimeSnapshot = {
  scoring_version?: 1 | 2;
  season?: SeasonSummary;
  server_now: string;
  match: TimeMatch | null;
  players: TimePlayer[];
  question?: TimeQuestion | null;
  legacy_active: boolean;
  feedback?: {
    id: string;
    correct: boolean;
    explanation: string;
    /** Actual server-recorded award, including legacy 100/0. */
    awarded_points?: number;
    at: string;
  } | null;
  own?: {
    /** Server deadline for this player only; absent on older deployments. */
    answer_available_at?: string | null;
    charge: number;
    shield_until?: string | null;
    /** Historical compatibility only; retired Freeze never blocks interaction. */
    freeze_until?: string | null;
    blackout_until?: string | null;
    double_points?: boolean;
    streak?: number;
    shield: boolean;
    reflect: boolean;
    protected_until: string | null;
    effect: TimeEffect | null;
    inventory: {
      id: string;
      kind: ItemType;
    }[];
  };
  opponent_status?: {
    shield: boolean;
    shield_until?: string | null;
    reflect: boolean;
    protected_until: string | null;
    effect_until: string | null;
    blackout_until?: string | null;
    freeze_until?: string | null;
  } | null;
  events?: {
    id: string;
    actor: string | null;
    target: string | null;
    kind: string;
    at: string;
    sequence?: number;
    item_kind?: ItemType | null;
    item_id?: string | null;
  }[];
  rematch?: RematchRequest | null;
  rejection?: string;
};
export type TimeCommand =
  | {
      action: "rematch";
      match_id: string;
      decision: "request" | "accept" | "decline";
    }
  | {
      action: "matchmake";
      mode: typeof rankedBattleSettings.mode;
      duration_seconds: typeof rankedBattleSettings.durationSeconds;
      unit_scope?: UnitScope;
    }
  | {
      action: "ready" | "cancel" | "leave";
      match_id: string;
    }
  | {
      action: "answer";
      match_id: string;
      instance_id: string;
      choice_id: string;
    }
  | {
      action: "item";
      match_id: string;
      item_id: string;
    };
