/** Synthetic presentation data only. No account/session IDs, answer key or persisted rewards. */
import { battleQuestions } from "@/features/battle/questions/catalog";
import type {
  BattleParticipant,
  BattleResultData,
  RematchRequest,
  RivalryRecord,
} from "@/features/battle/types";
export const previewPlayer: BattleParticipant = {
  id: "preview-player",
  nickname: "PREVIEW_VECTOR_01",
  rating: 1000,
  hasPhoto: false,
  kind: "student",
  titleId: "first_blood",
};
export const previewOpponent: BattleParticipant = {
  id: "preview-opponent",
  nickname: "INTEGRAL_02",
  rating: 1000,
  hasPhoto: false,
  kind: "student",
  titleId: "perfect_run",
};
export const previewQuestions = battleQuestions;
export const previewRivalry: RivalryRecord = {
  player_a: previewPlayer.id,
  player_b: previewOpponent.id,
  wins_a: 2,
  wins_b: 1,
  draws: 0,
  total_matches: 3,
  last_played: null,
};
export const previewRematch: RematchRequest = {
  source_match_id: "preview-match",
  requester_id: previewOpponent.id,
  opponent_id: previewPlayer.id,
  status: "requested",
  created_at: "2026-10-08T00:00:00Z",
  expires_at: "2026-10-08T00:01:00Z",
  accepted_match_id: null,
};
export const previewClock = Date.parse("2026-10-08T00:00:25Z");
export function previewResult(
  outcome: BattleResultData["outcome"],
  celebrate = false,
): BattleResultData {
  const victory = outcome === "victory",
    draw = outcome === "draw";
  const correct = victory ? 5 : draw ? 3 : 2;
  return {
    outcome,
    youCorrect: correct,
    opponentCorrect: draw ? 3 : victory ? 3 : 4,
    youElapsedMs: 93200,
    opponentElapsedMs: draw ? 93200 : 121000,
    ratingChange: { before: 1000, after: victory ? 1015 : draw ? 1000 : 985 },
    questions: previewQuestions.map((q, i) => ({
      id: q.id,
      youCorrect: i < correct,
      opponentCorrect: i < (draw ? 3 : victory ? 3 : 4),
    })),
    progression: {
      xp_earned: victory ? 100 : 50,
      xp_before: 175,
      total_xp: victory ? 275 : 225,
      level_before: 1,
      level_after: 2,
      max_momentum: correct,
      new_achievements: celebrate ? ["first_blood", "perfect_run"] : [],
    },
  };
}
