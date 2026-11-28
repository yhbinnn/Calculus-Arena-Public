export type { BattleQuestionData } from "./questions/catalog";
import type {
  AchievementId,
  ProgressionResult,
} from "@/features/progression/rules";
import type { SeasonSummary, RankedResult } from "@/features/seasons/types";
export type BattleParticipant = {
  id: string;
  nickname: string;
  rating: number | null;
  hasPhoto: boolean;
  photoVersion?: string;
  kind: "student";
  titleId?: AchievementId | null;
};
export type QuestionResult = {
  id: string;
  youCorrect: boolean;
  opponentCorrect: boolean;
};
export type BattleResultData = {
  outcome: "victory" | "defeat" | "draw";
  youCorrect: number;
  opponentCorrect: number;
  youElapsedMs: number;
  opponentElapsedMs: number;
  questions: readonly QuestionResult[];
  ratingChange: { before: number; after: number };
  progression?: ProgressionResult;
  ranked?: RankedResult;
  playerId?: string;
};
export type MatchStatus =
  | "waiting"
  | "countdown"
  | "active"
  | "completed"
  | "cancelled";
export type MatchResult = {
  winner: string | null;
  players: {
    user_id: string;
    correct: number;
    elapsed_ms: number;
    rating_before: number;
    rating_after: number;
  }[];
  questions: { id: string; correctness: Record<string, boolean> }[];
  progression?: Record<string, ProgressionResult>;
  rivalry?: RivalryRecord;
  ranked?: RankedResult;
};
export type RivalryRecord = {
  player_a: string;
  player_b: string;
  wins_a: number;
  wins_b: number;
  draws: number;
  total_matches: number;
  last_played: string | null;
};
export type RematchRequest = {
  source_match_id: string;
  requester_id: string;
  opponent_id: string;
  status: "requested" | "accepted" | "declined" | "expired";
  created_at: string;
  expires_at: string;
  accepted_match_id: string | null;
};
export type MatchRow = {
  id: string;
  status: MatchStatus;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  result_finalized: boolean;
  winner_user_id: string | null;
  revision: number;
  question_ids: string[];
  result: MatchResult | null;
};
export type MatchPlayerRow = {
  match_id: string;
  user_id: string;
  player_slot: number;
  joined_at: string;
  submitted_count: number;
  finished_at: string | null;
  is_current: boolean;
};
export type BattleSnapshot = {
  answer_available_at?: string | null;
  feedback?: { id: string; correct: boolean; at: string } | null;
  server_now: string;
  match: MatchRow | null;
  players: (MatchPlayerRow & { participant: BattleParticipant })[];
  rivalry?: RivalryRecord | null;
  rematch?: RematchRequest | null;
  season?: SeasonSummary;
};
