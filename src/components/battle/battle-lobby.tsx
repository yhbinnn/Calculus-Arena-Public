"use client";
import { ArrowRight, Crosshair, Swords } from "lucide-react";
import { useEffect, useRef } from "react";
import type { BattleParticipant } from "@/features/battle/types";
import { RecentBattles } from "./recent-battles";
import { BattlePlayerCard } from "./battle-player-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { ReactNode } from "react";
import type { SeasonSummary } from "@/features/seasons/types";
import { SeasonBanner } from "@/components/seasons/season-banner";
import { ButtonLink } from "@/components/ui/button-link";
export function BattleLobby({
  player,
  onFind,
  pending,
  level,
  totalXp,
  showHistory = true,
  season,
  secondaryAction,
}: {
  player: BattleParticipant;
  onFind: () => void;
  pending: boolean;
  level?: number;
  totalXp?: number;
  showHistory?: boolean;
  season?: SeasonSummary;
  secondaryAction?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="space-y-6">
      {season && <SeasonBanner summary={season} />}
      <section className="game-lobby" aria-labelledby="lobby-heading">
        <div className="game-lobby-toolbar">
          <div className="flex items-center gap-3">
            <Swords size={18} className="text-electric" aria-hidden="true" />
            <h2
              ref={heading}
              id="lobby-heading"
              tabIndex={-1}
              className="font-semibold"
            >
              Play
            </h2>
            <span className="arena-label text-muted">1V1</span>
          </div>
          <Badge variant="outline">AP CALCULUS</Badge>
          <div className="w-full md:hidden">
            <Button
              disabled={pending}
              onClick={onFind}
              type="button"
              className="game-play-button w-full"
            >
              <Swords size={18} aria-hidden="true" />
              {pending ? "FINDING MATCH…" : "NEW BATTLE"}
              <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="game-lobby-stage">
          <BattlePlayerCard
            player={player}
            level={level}
            totalXp={totalXp}
            beam
          />
          <div className="game-mode-stage">
            <p className="arena-label text-muted">GAME MODE</p>
            <div className="duel-emblem" aria-hidden="true">
              <Crosshair size={66} strokeWidth={1} />
              <i />
            </div>
            <h3 className="mt-6 font-display text-4xl font-bold tracking-tight sm:text-5xl">
              CALCULUS DUEL
            </h3>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="arena-tag">5 QUESTIONS</span>
              <span className="arena-tag">ACCURACY FIRST</span>
              <span className="arena-tag">SPEED TIEBREAK</span>
            </div>
            <div className="mt-auto hidden pt-9 md:block">
              <Button
                disabled={pending}
                onClick={onFind}
                type="button"
                className="game-play-button"
              >
                <Swords size={18} aria-hidden="true" />
                {pending ? "FINDING MATCH…" : "NEW BATTLE"}
                <ArrowRight size={18} aria-hidden="true" />
              </Button>
              <p className="mt-3 text-[11px] text-muted">
                Season Elo · opponent strength matters · lifetime XP stays
              </p>
            </div>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap gap-3">
        {secondaryAction}
        <ButtonLink href="/leaderboard" variant="secondary">
          SEASON LEADERBOARD
        </ButtonLink>
      </div>
      {showHistory && (
        <div className="arena-panel p-5 sm:p-7">
          <RecentBattles userId={player.id} />
        </div>
      )}
    </div>
  );
}
