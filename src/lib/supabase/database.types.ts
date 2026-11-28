import type {
  TimeSnapshot,
  TimeMatch,
  TimePlayer,
} from "@/features/time-attack/types";
import type {
  MatchRow,
  MatchPlayerRow,
  RematchRequest,
  RivalryRecord,
} from "@/features/battle/types";
import type {
  AchievementId,
  PlayerProgression,
  UnlockedAchievement,
} from "@/features/progression/rules";
import type {
  SeasonBoard,
  AdminSeasonBoard,
  ExportSeasonBoard,
} from "@/features/seasons/types";
import type { RegisteredGoogleUser } from "@/features/admin/registered-users";
// Application contract for the checked-in SQL migrations. Regenerate/review when the schema changes.
export type Profile = {
  id: string;
  email: string;
  real_name: string | null;
  nickname: string | null;
  profile_image_path: string | null;
  role: "student" | "admin";
  wins: number;
  losses: number;
  rating: number;
  current_streak: number;
  best_streak: number;
  total_xp: number;
  equipped_title_id: AchievementId | null;
  onboarding_completed: boolean;
  created_at: string;
  updated_at: string;
};

export type SchoolProfile = Pick<
  Profile,
  | "id"
  | "nickname"
  | "profile_image_path"
  | "wins"
  | "losses"
  | "rating"
  | "current_streak"
  | "best_streak"
>;

type Rpc<Args, Returns> = { Args: Args; Returns: Returns };
export type Database = {
  public: {
    Tables: {
      arena_time_matches: {
        Row: TimeMatch;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      arena_time_players: {
        Row: TimePlayer;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      user_achievements: {
        Row: UnlockedAchievement & { user_id: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      battle_rematch_requests: {
        Row: RematchRequest;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      battle_matches: {
        Row: MatchRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      battle_match_players: {
        Row: MatchPlayerRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      profiles: {
        Row: Profile;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      admin_registered_google_users: Rpc<Record<string, never>, RegisteredGoogleUser[]>;
      question_bank_list: Rpc<
        Record<string, never>,
        import("@/features/question-bank/schema").StoredBankQuestion[]
      >;
      question_bank_import: Rpc<
        {
          p_questions: import("@/features/question-bank/schema").BankQuestion[];
        },
        number
      >;
      question_bank_transition: Rpc<
        { p_id: string; p_action: string; p_revision: number },
        undefined
      >;
      arena_time_request: Rpc<
        {
          p_user_id: string;
          p_action: string;
          p_payload?: Record<string, unknown>;
        },
        TimeSnapshot | { history: TimeMatch[] }
      >;
      arena_time_sweep: Rpc<Record<string, never>, number>;
      ranked_board: Rpc<{ p_season?: string }, SeasonBoard>;
      ranked_admin_board: Rpc<{ p_season?: string }, AdminSeasonBoard>;
      ranked_schedule_official: Rpc<
        { p_season: string | null; p_start: string; p_end: string; p_reason: string },
        string
      >;
      ranked_declare_official: Rpc<{ p_season: string; p_reason: string }, undefined>;
      ranked_confirm_season_awards: Rpc<{ p_season: string; p_reason: string }, undefined>;
      ranked_configure: Rpc<
        {
          p_top: number;
          p_min_matches: number;
          p_min_opponents: number;
          p_approved: boolean;
          p_reason: string;
        },
        undefined
      >;
      ranked_approve_policy: Rpc<
        { p_season: string; p_approved: boolean; p_reason: string },
        undefined
      >;
      ranked_review: Rpc<
        {
          p_season: string;
          p_user: string;
          p_decision: string;
          p_reason: string;
        },
        undefined
      >;
      ranked_integrity_review: Rpc<
        {
          p_season: string;
          p_user: string;
          p_confirmed: boolean;
          p_reason: string;
        },
        undefined
      >;
      ranked_export: Rpc<{ p_season: string }, ExportSeasonBoard>;
      get_player_progression: Rpc<{ p_id: string }, PlayerProgression | null>;
      equip_profile_title: Rpc<{ p_title_id: string | null }, undefined>;
      battle_rematch: Rpc<
        {
          p_user_id: string;
          p_match_id: string;
          p_action: "request" | "accept" | "decline";
        },
        string
      >;
      battle_is_member: Rpc<{ p_match_id: string }, boolean>;
      battle_matchmake: Rpc<{ p_user_id: string }, string>;
      battle_cancel_queue: Rpc<
        { p_user_id: string; p_match_id: string },
        string
      >;
      battle_snapshot: Rpc<
        { p_user_id: string; p_match_id?: string },
        {
          server_now: string;
          answer_available_at?: string | null;
          feedback?: { id: string; correct: boolean; at: string } | null;
          match: MatchRow | null;
          players: MatchPlayerRow[];
          rivalry: RivalryRecord | null;
          rematch: RematchRequest | null;
        }
      >;
      battle_submit_answer: Rpc<
        {
          p_user_id: string;
          p_match_id: string;
          p_question_id: string;
          p_submitted_answer: string;
          p_is_correct: boolean;
        },
        string
      >;
      is_approved_student: Rpc<Record<string, never>, boolean>;
      ensure_profile: Rpc<Record<string, never>, Profile[]>;
      complete_onboarding: Rpc<
        { p_real_name: string; p_nickname: string },
        Profile[]
      >;
      update_nickname: Rpc<{ p_nickname: string }, Profile[]>;
      claim_photo_upload: Rpc<Record<string, never>, boolean>;
      attach_profile_photo: Rpc<Record<string, never>, undefined>;
      get_school_profile: Rpc<{ p_id: string }, SchoolProfile[]>;
      get_school_profile_page: Rpc<
        { p_id: string },
        Pick<Profile, "id" | "real_name" | "nickname" | "profile_image_path" | "rating">[]
      >;
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
