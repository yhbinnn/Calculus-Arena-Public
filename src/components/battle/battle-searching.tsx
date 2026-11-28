"use client";
import { Crosshair } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BorderBeam } from "@/components/ui/border-beam";
export function BattleSearching({
  pending,
  onCancel,
}: {
  pending: boolean;
  onCancel: () => void;
}) {
  return (
    <section
      className="game-search relative overflow-hidden"
      aria-labelledby="search-heading"
    >
      <div className="search-radar" aria-hidden="true">
        <span />
        <span />
        <Crosshair size={36} />
      </div>
      <p className="arena-label text-electric">MATCHMAKING</p>
      <h2
        id="search-heading"
        className="mt-4 text-3xl font-bold tracking-tight sm:text-5xl"
      >
        Finding opponent
      </h2>
      <p role="status" className="mt-4 text-sm text-muted">
        Waiting for another player…
      </p>
      <Button
        variant="outline"
        type="button"
        disabled={pending}
        onClick={onCancel}
        className="mt-8 h-12 px-8"
      >
        CANCEL SEARCH
      </Button>
      <BorderBeam duration={6} size={100} />
    </section>
  );
}
