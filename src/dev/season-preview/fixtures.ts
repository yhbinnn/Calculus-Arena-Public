/** Development-only synthetic presentation fixtures. No account/session/grade data. */
import type { AdminSeasonBoard } from "@/features/seasons/types";
export const fixtureId = "11111111-1111-4111-8111-111111111111";
export const fixtureBoard: AdminSeasonBoard = {
  active_season: "2026-10-01",
  season: {
    id: "2026-10-01",
    starts_at: "2026-09-30T15:00:00Z",
    ends_at: "2026-10-31T15:00:00Z",
    finalized_at: null,
    reward_policy: {
      top_places: 3,
      minimum_matches: 10,
      minimum_opponents: 2,
      version: 1,
    },
    ranking_rules: {
      initial_rp: 1000,
      k_factor: 24,
      daily_pair_cap: 10,
      season_pair_cap: null,
    },
    policy_approved: false,
  },
  seasons: [
    { id: "2026-10-01", finalized: false },
    { id: "2026-09-01", finalized: true },
  ],
  entries: [
    {
      user_id: fixtureId,
      display_name: "SEASON_REVIEW_FIXTURE",
      rank: 1,
      rp: 1142,
      wins: 8,
      losses: 2,
      draws: 0,
      matches: 10,
      distinct_opponents: 3,
      provisional_eligible: true,
      reward_status: "pending",
    },
    {
      user_id: "22222222-2222-4222-8222-222222222222",
      display_name: "INTEGRAL_02",
      rank: 2,
      rp: 1120,
      wins: 7,
      losses: 2,
      draws: 1,
      matches: 10,
      distinct_opponents: 2,
      provisional_eligible: true,
      reward_status: "pending",
    },
    {
      user_id: "33333333-3333-4333-8333-333333333333",
      display_name: "VECTOR_03",
      rank: 3,
      rp: 1050,
      wins: 4,
      losses: 2,
      draws: 0,
      matches: 6,
      distinct_opponents: 2,
      provisional_eligible: false,
      reward_status: "pending",
    },
  ],
  your_position: null,
  configuration: {
    top_places: 3,
    minimum_matches: 10,
    minimum_opponents: 2,
    version: 1,
    teacher_approved: false,
  },
  integrity: [],
  reviews: [],
  audit: [],
};
for (let rank = 4; rank <= 15; rank++) {
  fixtureBoard.entries.push({
    user_id: `00000000-0000-4000-8000-${String(rank).padStart(12, "0")}`,
    display_name: `CONTENDER_${String(rank).padStart(2, "0")}`,
    rank,
    rp: 1040 - (rank - 4) * 20,
    wins: 2,
    losses: rank - 2,
    draws: 0,
    matches: rank,
    distinct_opponents: 2,
    provisional_eligible: false,
    reward_status: "pending",
  });
}
fixtureBoard.your_position = fixtureBoard.entries[0]!;
export const finalizedBoard: AdminSeasonBoard = {
  ...fixtureBoard,
  season: {
    ...fixtureBoard.season,
    id: "2026-09-01",
    starts_at: "2026-08-31T15:00:00Z",
    ends_at: "2026-09-30T15:00:00Z",
    finalized_at: "2026-09-30T15:00:01Z",
    policy_approved: true,
  },
  entries: fixtureBoard.entries.map((e, i) => ({
    ...e,
    reward_status: i === 0 ? "approved" : i === 1 ? "pending" : "rejected",
  })),
  audit: [
    {
      id: 1,
      at: "2026-10-01T00:00:00+09:00",
      actor: null,
      season_id: "2026-09-01",
      user_id: null,
      action: "finalized",
      details: { note: "Synthetic local review event" },
    },
  ],
};

finalizedBoard.your_position = finalizedBoard.entries[0]!;
