"use client";
import { useState } from "react";
import { GameClientFrame } from "@/components/layout/game-client-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BattleLobby } from "@/components/battle/battle-lobby";
import { BattleResults } from "@/components/battle/battle-results";
import {
  previewPlayer,
  previewOpponent,
  previewResult,
  previewRivalry,
  previewRematch,
  previewClock,
} from "@/dev/battle-preview/fixtures";
import { BattleSearching } from "@/components/battle/battle-searching";
import { RankedLeaderboard } from "@/components/seasons/ranked-leaderboard";
import { SeasonSelector } from "@/components/seasons/season-selector";
import { fixtureBoard, finalizedBoard, fixtureId } from "./fixtures";
export function SeasonPreview() {
  const [view, setView] = useState("lobby");
  const screens = [
    ["lobby", "Ranked lobby"],
    ["current", "Current standings"],
    ["archive", "Finalized standings"],
    ["search", "Matchmaking"],
    ["results", "Last result & rematch"],
  ];
  return (
    <GameClientFrame
      eyebrow="LOCAL SEASON REVIEW"
      title={screens.find((s) => s[0] === view)?.[1] ?? "Season preview"}
      identity={<Badge variant="outline">DEVELOPMENT ONLY</Badge>}
      navigation={
        <div className="flex flex-wrap gap-2 lg:flex-col">
          {screens.map(([id, label]) => (
            <Button
              key={id}
              variant={view === id ? "secondary" : "ghost"}
              onClick={() => setView(id!)}
              className="min-h-11"
              aria-pressed={view === id}
            >
              {label}
            </Button>
          ))}
        </div>
      }
    >
      <p className="mb-6 rounded border border-warning/40 p-4 text-xs leading-6 text-warning">
        Synthetic local presentation only. No rankings, grades, approvals or
        matches are written. No teacher dashboard is required. Review the shared standings here.
      </p>
      {["current", "archive"].includes(view) && (
        <SeasonSelector
          board={view === "archive" ? finalizedBoard : fixtureBoard}
          onSelect={(id) => setView(id === "2026-10-01" ? "current" : "archive")}
        />
      )}
      {view === "lobby" && (
        <BattleLobby
          player={{
            id: fixtureId,
            nickname: "SEASON_REVIEW_FIXTURE",
            rating: 1015,
            hasPhoto: false,
            kind: "student",
          }}
          level={2}
          totalXp={275}
          pending={false}
          showHistory={false}
          season={{
            season: fixtureBoard.season,
            position: fixtureBoard.your_position,
          }}
          onFind={() => setView("search")}
          secondaryAction={
            <Button variant="outline" onClick={() => setView("results")}>
              LAST RESULT &amp; REMATCH
            </Button>
          }
        />
      )}{" "}
      {view === "current" && (
        <RankedLeaderboard board={fixtureBoard} currentUserId={fixtureId} />
      )}{" "}
      {view === "archive" && (
        <RankedLeaderboard board={finalizedBoard} currentUserId={fixtureId} />
      )}{" "}
      {view === "results" && (
        <BattleResults
          player={{
            ...previewPlayer,
            id: fixtureId,
            nickname: "SEASON_REVIEW_FIXTURE",
          }}
          opponent={previewOpponent}
          result={{
            ...previewResult("victory"),
            playerId: fixtureId,
            ranked: {
              season_id: fixtureBoard.season.id,
              counted: true,
              reason: "ranked",
              players: { [fixtureId]: { before: 1130, after: 1142 } },
            },
          }}
          matchId="local-season-result"
          pending={false}
          rivalry={previewRivalry}
          rematch={{ ...previewRematch, opponent_id: fixtureId }}
          serverNow={previewClock}
          onAgain={() => setView("search")}
          onBack={() => setView("lobby")}
          onRematch={() => setView("search")}
        />
      )}
      {view === "search" && (
        <BattleSearching pending={false} onCancel={() => setView("lobby")} />
      )}
    </GameClientFrame>
  );
}
