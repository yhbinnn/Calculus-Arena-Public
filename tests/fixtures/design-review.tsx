"use client";
/** Isolated visual fixtures only. No session, database, grading or matchmaking substitution. */
import { useRef, useState } from "react";
import { AccountShell } from "@/components/layout/account-shell";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";
import { BattleLobby } from "@/components/battle/battle-lobby";
import { BattleMatchFound } from "@/components/battle/battle-match-found";
import { BattleQuestion } from "@/components/battle/battle-question";
import { BattleOpponent } from "@/components/battle/battle-opponent";
import { BattleProgress } from "@/components/battle/battle-progress";
import { BattleTimer } from "@/components/battle/battle-timer";
import { BattleWaiting } from "@/components/battle/battle-waiting";
import { BattleResults } from "@/components/battle/battle-results";
import { ProfileProgression } from "@/components/profiles/profile-progression";
import { ProfileStats } from "@/components/profiles/profile-stats";
import { PlayerIdentityCard } from "@/components/arena/player-identity-card";
import { LeaderboardTable } from "@/components/leaderboard/leaderboard-table";
import { battleQuestions } from "@/features/battle/questions/catalog";
import type { Profile } from "@/lib/supabase/database.types";
import type {
  BattleParticipant,
  BattleResultData,
  RematchRequest,
} from "@/features/battle/types";
import type { PlayerProgression } from "@/features/progression/rules";
const A = "11111111-1111-4111-8111-111111111111",
  B = "22222222-2222-4222-8222-222222222222";
const player: BattleParticipant = {
  id: A,
  nickname: "VECTOR_01",
  rating: 1015,
  hasPhoto: false,
  kind: "student",
  titleId: "perfect_run",
};
const opponent: BattleParticipant = {
  id: B,
  nickname: "INTEGRAL_02",
  rating: 985,
  hasPhoto: false,
  kind: "student",
  titleId: "first_blood",
};
const progression: PlayerProgression = {
  total_xp: 225,
  equipped_title_id: "perfect_run",
  achievements: [
    { achievement_id: "first_blood", unlocked_at: "2026-10-08T00:00:00Z" },
    { achievement_id: "perfect_run", unlocked_at: "2026-10-08T00:00:00Z" },
  ],
};
const profile = {
  id: A,
  email: "fixture@example.invalid",
  real_name: "Fixture Player",
  nickname: player.nickname,
  role: "student",
  onboarding_completed: true,
  profile_image_path: null,
  rating: 1015,
  wins: 3,
  losses: 2,
  current_streak: 1,
  best_streak: 2,
  total_xp: 225,
  equipped_title_id: "perfect_run",
  created_at: "2026-10-08T00:00:00Z",
  updated_at: "2026-10-08T00:00:00Z",
} satisfies Profile;
const result: BattleResultData = {
  outcome: "victory",
  youCorrect: 5,
  opponentCorrect: 3,
  youElapsedMs: 93200,
  opponentElapsedMs: 121000,
  ratingChange: { before: 1000, after: 1015 },
  questions: battleQuestions.map((q, i) => ({
    id: q.id,
    youCorrect: true,
    opponentCorrect: i < 3,
  })),
  progression: {
    xp_earned: 100,
    xp_before: 125,
    total_xp: 225,
    level_before: 1,
    level_after: 2,
    max_momentum: 5,
    new_achievements: ["perfect_run"],
  },
};
const rivalry = {
  player_a: A,
  player_b: B,
  wins_a: 3,
  wins_b: 2,
  draws: 0,
  total_matches: 5,
  last_played: null,
};
const request: RematchRequest = {
  source_match_id: A,
  requester_id: B,
  opponent_id: A,
  status: "requested",
  created_at: "2026-10-08T00:00:00Z",
  expires_at: "2026-10-08T00:01:00Z",
  accepted_match_id: null,
};
const states = [
  "hq",
  "lobby",
  "match",
  "active",
  "clutch",
  "locked",
  "waiting",
  "victory",
  "defeat",
  "draw",
  "rematch",
  "rematch-expired",
  "profile",
  "leaderboard",
] as const;
export function DesignReview() {
  const [state, setState] = useState<string>("hq");
  const [feedback, setFeedback] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const question = state === "clutch" ? battleQuestions[4] : battleQuestions[2];
  const shownResult: BattleResultData =
    state === "defeat"
      ? {
          ...result,
          outcome: "defeat",
          youCorrect: 3,
          opponentCorrect: 5,
          ratingChange: { before: 1000, after: 985 },
          questions: result.questions.map((q, i) => ({
            ...q,
            youCorrect: i < 3,
            opponentCorrect: true,
          })),
          progression: {
            xp_earned: 50,
            xp_before: 125,
            total_xp: 175,
            level_before: 1,
            level_after: 1,
            max_momentum: 3,
            new_achievements: [],
          },
        }
      : state === "draw"
        ? {
            ...result,
            outcome: "draw",
            opponentCorrect: 5,
            opponentElapsedMs: result.youElapsedMs,
            ratingChange: { before: 1000, after: 1000 },
            questions: result.questions.map((q) => ({
              ...q,
              opponentCorrect: true,
            })),
            progression: {
              ...result.progression!,
              xp_earned: 75,
              total_xp: 200,
            },
          }
        : result;
  return (
    <>
      <div className="page-width mt-6 rounded-lg border border-warning/50 p-4">
        <p className="text-sm text-warning">
          LOCAL VISUAL FIXTURES — synthetic players, no account session. Battle
          actions are local only; do not submit account settings.
        </p>
        <label className="mt-4 block text-xs text-muted" htmlFor="review-state">
          Review screen
        </label>
        <select
          id="review-state"
          className="text-field mt-2 max-w-sm"
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setFeedback("");
          }}
        >
          {states.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <p role="status" className="mt-2 text-xs text-muted">
          {feedback}
        </p>
      </div>
      <AccountShell
        profile={profile}
        eyebrow="LOCAL DESIGN REVIEW // FIXTURE"
        title={
          state === "hq"
            ? "WELCOME BACK, VECTOR_01"
            : state === "profile"
              ? "PLAYER DOSSIER"
              : state === "leaderboard"
                ? "THE CLIMB"
                : "THE ARENA"
        }
      >
        {state === "hq" && (
          <DashboardOverview
            profile={profile}
          />
        )}
        {state === "lobby" && (
          <BattleLobby
            player={player}
            level={2}
            pending={false}
            onFind={() => setState("match")}
          />
        )}
        {state === "match" && (
          <BattleMatchFound
            player={player}
            opponent={opponent}
            countdown={3}
            rivalry={rivalry}
            matchId="fixture-match"
          />
        )}
        {["active", "clutch", "locked"].includes(state) && question && (
          <>
            <div
              className={`arena-panel battle-hud mb-6 grid grid-cols-2 gap-4 p-4 ${state === "clutch" ? "is-clutch" : ""}`}
            >
              <div className="space-y-4">
                <BattleOpponent participant={player} label="You" compact />
                <BattleProgress
                  label="You"
                  completed={state === "clutch" ? 4 : 2}
                  total={5}
                  current
                />
              </div>
              <div className="space-y-4">
                <BattleOpponent
                  participant={opponent}
                  label="Opponent"
                  compact
                />
                <BattleProgress label="Opponent" completed={3} total={5} />
              </div>
            </div>
            <div className="mb-5 flex justify-end">
              <BattleTimer elapsedMs={43210} />
            </div>
            <BattleQuestion
              key={state}
              question={question}
              number={state === "clutch" ? 5 : 3}
              total={5}
              locked={state === "locked"}
              pending={false}
              headingRef={heading}
              pressure={{
                final: state === "clutch",
                clutch: state === "clutch",
                close: true,
              }}
              onSubmit={() => setState("locked")}
            />
          </>
        )}
        {state === "waiting" && (
          <BattleWaiting
            player={player}
            opponent={opponent}
            total={5}
            opponentCompleted={3}
            finishedMs={93200}
          />
        )}
        {["victory", "defeat", "draw", "rematch", "rematch-expired"].includes(
          state,
        ) && (
          <BattleResults
            key={state}
            player={player}
            opponent={opponent}
            result={shownResult}
            rivalry={rivalry}
            rematch={state.startsWith("rematch") ? request : null}
            serverNow={Date.parse(
              state === "rematch-expired"
                ? "2026-10-08T00:01:01Z"
                : "2026-10-08T00:00:25Z",
            )}
            pending={false}
            matchId={`fixture-${state}`}
            onAgain={() => setState("lobby")}
            onRematch={(decision) =>
              setFeedback(`Fixture action: ${decision}; no request sent.`)
            }
          />
        )}
        {state === "profile" && (
          <>
            <section className="arena-panel mb-5 p-6">
              <PlayerIdentityCard
                id={A}
                nickname={player.nickname}
                hasPhoto={false}
                rating={1015}
                progression={progression}
              />
            </section>
            <ProfileStats profile={profile} />
            <ProfileProgression progression={progression} editable />
          </>
        )}
        {state === "leaderboard" && (
          <LeaderboardTable
            currentUserId={A}
            entries={[
              {
                rank: 1,
                profile: { ...profile, nickname: "LONG_PLAYER_NICKNAME_1234" },
              },
              {
                rank: 2,
                profile: {
                  ...profile,
                  id: B,
                  nickname: opponent.nickname,
                  rating: 985,
                  wins: 2,
                  losses: 3,
                },
              },
            ]}
          />
        )}
      </AccountShell>
    </>
  );
}
