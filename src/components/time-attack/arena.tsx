"use client";
import { useState } from "react";
import type { SeasonSummary } from "@/features/seasons/types";
import { Button } from "@/components/ui/button";
import { useTimeSession } from "@/features/time-attack/use-time-session";
import type { BattleParticipant } from "@/features/battle/types";
import { rankedBattleSettings } from "@/features/time-attack/rules";
import type { UnitScope } from "@/features/time-attack/unit-scope";
import { RankedLobby } from "./ranked-lobby";
import { TimeBattleScreen } from "./battle-screen";
import { TimeResults } from "./results";
import Link from "next/link";
export function TimeAttackArena({
  player,
  totalXp,
  season,
}: {
  player: BattleParticipant;
  totalXp: number;
  season?: SeasonSummary;
}) {
  const session = useTimeSession();
  const [unitScope, setUnitScope] = useState<UnitScope>("all"),
    [closedResult, setClosedResult] = useState<string | null>(null),
    [viewResult, setViewResult] = useState<string | null>(null);
  const snapshot = session.snapshot,
    m = snapshot?.match;
  const currentSeason = snapshot?.season ?? season;
  const currentXp =
    m?.result?.players.find((p) => p.user_id === player.id)?.total_xp ??
    totalXp;
  const finished = !!m && ["completed", "cancelled"].includes(m.status);
  const showResult =
    !!m?.result &&
    (viewResult === m.id ||
      (session.completedId === m.id && closedResult !== m.id));
  const find = () => {
    setViewResult(null);
    if (m) setClosedResult(m.id);
    void session.command({
      action: "matchmake",
      mode: rankedBattleSettings.mode,
      duration_seconds: rankedBattleSettings.durationSeconds,
      unit_scope: unitScope,
    });
  };
  const findAgain = () => {
    if (!m) {
      find();
      return;
    }
    setViewResult(null);
    setClosedResult(m.id);
    void session.command({
      action: "matchmake",
      mode: rankedBattleSettings.mode,
      duration_seconds: rankedBattleSettings.durationSeconds,
      unit_scope: m.unit_scope ?? "all",
    });
  };
  return (
    <div className="space-y-5">
      {session.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 p-4 text-sm text-warning"
        >
          <span>{session.error}</span>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => void session.refresh()}
            disabled={session.busy}
          >
            RESTORE MATCH
          </Button>
        </div>
      )}
      {m && !finished && snapshot ? (
        <TimeBattleScreen
          snapshot={snapshot}
          playerId={player.id}
          now={session.now}
          busy={session.busy}
          answerPending={session.answerPending}
          reconnecting={session.reconnecting}
          error={session.error}
          onRestore={() => void session.refresh()}
          onCommand={(command) => void session.command(command)}
        />
      ) : showResult && snapshot ? (
        <TimeResults
          snapshot={snapshot}
          playerId={player.id}
          busy={session.busy}
          onAgain={findAgain}
          onRematch={(decision) =>
            void session.command({
              action: "rematch",
              match_id: m!.id,
              decision,
            })
          }
          serverNow={session.now}
          onBack={() => {
            setClosedResult(m!.id);
            setViewResult(null);
          }}
        />
      ) : (
        <RankedLobby
          player={player}
          totalXp={currentXp}
          season={currentSeason}
          unitScope={unitScope}
          onUnitScope={setUnitScope}
          onFind={find}
          loading={session.loading}
          busy={session.busy}
          legacyActive={snapshot?.legacy_active}
        >
          <div className="flex flex-wrap gap-4">
            {finished && m.result && (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setViewResult(m.id)}
              >
                LAST RESULT
              </Button>
            )}
          </div>
          <Link href="/dashboard" className="account-inline-link">
            View match history in Stats →
          </Link>
        </RankedLobby>
      )}
    </div>
  );
}
