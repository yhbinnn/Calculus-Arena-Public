/** Synthetic presentation records only. Never used by authenticated application pages. */
import type { TimeMatch } from "@/features/time-attack/types";
import { fixtureBoard, fixtureId } from "@/dev/season-preview/fixtures";
import { seasonSummary } from "@/features/seasons/types";
const opponent = "22222222-2222-4222-8222-222222222222";
export const sampleHistory: TimeMatch[] = ["normal", "items", "normal"].map(
  (mode, index) => ({
    id: `sample-match-${index}`,
    mode: mode as "normal" | "items",
    unit_scope: index === 1 ? 2 : null,
    duration_seconds: 180,
    status: "completed",
    created_at: "2026-10-20T08:00:00Z",
    started_at: "2026-10-20T08:00:10Z",
    ends_at: "2026-10-20T08:03:10Z",
    finalized_at: `2026-10-${20 - index}T08:03:10Z`,
    revision: 1,
    result: {
      winner: index === 1 ? opponent : fixtureId,
      reason: "time_limit",
      ranked:
        index === 2
          ? false
          : {
              season_id: "2026-10-01",
              counted: true,
              reason: "ranked",
              players: {
                [fixtureId]: {
                  before: index === 1 ? 1130 : 1118,
                  after: index === 1 ? 1120 : 1130,
                },
              },
            },
      players: [
        {
          user_id: fixtureId,
          score: index === 1 ? 200 : 400,
          correct: index === 1 ? 5 : 8,
          attempted: 10,
          items_used: 0,
          xp_earned: 50,
          xp_before: 200,
          total_xp: 250,
          level_before: 2,
          level_after: 2,
        },
        {
          user_id: opponent,
          score: 300,
          correct: 6,
          attempted: 10,
          items_used: 0,
          xp_earned: 50,
          xp_before: 200,
          total_xp: 250,
          level_before: 2,
          level_after: 2,
        },
      ],
    },
  }),
);

const changes = [12, -8, 14, -7, 13, 11, -10, 12, -8, 13];
const scopes = [1, 2, 3, 4, null, 1, 3, 2, 4, 1] as const;
const previewSeason = seasonSummary(fixtureBoard);
const wins = changes.filter((change) => change > 0).length;
let rp = previewSeason.season.ranking_rules.initial_rp;
const previewMatches = changes.map((change, index): TimeMatch => {
  const template = sampleHistory[change > 0 ? 0 : 1]!;
  const before = rp;
  rp += change;
  const finalized = `2026-10-${11 + index}T08:03:10Z`;
  return {
    ...template,
    id: `stats-preview-${index}`,
    unit_scope: scopes[index],
    finalized_at: finalized,
    result: {
      ...template.result!,
      ranked: {
        season_id: previewSeason.season.id,
        counted: true,
        reason: "ranked",
        players: { [fixtureId]: { before, after: rp } },
      },
    },
  };
});

export const statsPreview = {
  season: {
    ...previewSeason,
    position: {
      ...previewSeason.position!,
      rank: 2,
      rp,
      wins,
      losses: changes.length - wins,
      draws: 0,
      matches: changes.length,
    },
  },
  matches: previewMatches.reverse(),
};
