import type { AchievementId } from "../progression/catalog";

export type RewardPolicy = {
  top_places: number;
  minimum_matches: number;
  minimum_opponents: number;
  version: number;
};
export type RankedRules = {
  initial_rp: number;
  placement_matches?: number;
  k_factor: number;
  daily_pair_cap: number;
  season_pair_cap: number | null;
};
export type SeasonPhase = "scheduled" | "live" | "finalizing" | "finalized";
export type Season = {
  id: string;
  starts_at: string;
  ends_at: string;
  finalized_at: string | null;
  reward_policy: RewardPolicy;
  ranking_rules: RankedRules;
  policy_approved: boolean;
  custom_schedule?: boolean;
  phase?: SeasonPhase;
};
export type RankedEntry = {
  user_id: string;
  display_name: string;
  has_photo?: boolean;
  equipped_title_id?: AchievementId | null;
  rank: number;
  rp: number;
  wins: number;
  losses: number;
  draws: number;
  matches: number;
  distinct_opponents: number;
  provisional_eligible: boolean;
  reward_status: "pending" | "approved" | "rejected";
};
export type SeasonHistoryEntry = {
  season_id: string;
  rank: number;
  rp?: number;
  matches?: number;
  wins?: number;
  losses?: number;
  draws?: number;
  official: boolean;
};

export type SeasonBoard = {
  active_season: string;
  season: Season;
  seasons: { id: string; finalized: boolean; starts_at?: string; phase?: SeasonPhase }[];
  entries: RankedEntry[];
  your_position: RankedEntry | null;
  your_placement_matches?: number;
};
export type SeasonSummary = {
  season: Season;
  position: RankedEntry | null;
  placementMatches?: number;
};

export function seasonSummary(board: SeasonBoard): SeasonSummary {
  return {
    season: board.season,
    position: board.your_position,
    placementMatches: board.your_placement_matches,
  };
}
export type RankedResult = {
  season_id: string;
  counted: boolean;
  reason:
    | "ranked"
    | "insufficient_activity"
    | "incomplete"
    | "daily_pair_limit"
    | "season_pair_limit"
    | "season_closed"
    | "integrity_hold"
    | "duplicate_identity";
  players: Partial<Record<string, { before: number; after: number }>>;
  placements?: Record<string, number>;
  placement_target?: number;
  placement_completed?: string[];
};
export type RankedAudit = {
  id: number;
  at: string;
  actor: string | null;
  season_id: string | null;
  user_id: string | null;
  action: string;
  details: Record<string, unknown>;
};
export type AdminSeasonBoard = SeasonBoard & {
  identities?: Record<string, string>;
  verified_school_emails?: Record<string, string>;
  custom_scheduling?: boolean;
  official_rewards?: {
    next_season_id: string;
    next_declared: boolean;
    is_official: boolean;
    confirmed_at: string | null;
  };
  placement_entries?: Pick<RankedEntry, "user_id" | "display_name" | "matches">[];
  configuration: RewardPolicy & { teacher_approved: boolean };
  integrity: { user_id: string; confirmed: boolean; reason: string }[];
  reviews: {
    user_id: string;
    decision: "approved" | "rejected";
    reason: string;
    reviewer: string;
    updated_at: string;
  }[];
  audit: RankedAudit[];
};
export type ExportSeasonBoard = SeasonBoard & {
  verification: {
    user_id: string;
    real_name: string | null;
  }[];
};
