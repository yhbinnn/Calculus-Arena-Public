"use client";
import { useRouter } from "next/navigation";
import type { SeasonBoard } from "@/features/seasons/types";
import { seasonLabel } from "@/features/seasons/rules";
export function SeasonSelector({
  board,
  admin = false,
  onSelect,
}: {
  board: SeasonBoard;
  admin?: boolean;
  onSelect?: (id: string) => void;
}) {
  const router = useRouter();
  return (
    <div className="mb-6">
      <label htmlFor="ranked-season" className="arena-label mr-3 text-muted">
        SEASON
      </label>
      <select
        id="ranked-season"
        className="text-field !w-auto max-w-full"
        value={board.season.id}
        onChange={(e) =>
          onSelect
            ? onSelect(e.target.value)
            : router.push(
                `${admin ? "/admin/seasons" : "/leaderboard"}?season=${encodeURIComponent(e.target.value)}`,
              )
        }
      >
        {board.seasons.map((s) => (
          <option key={s.id} value={s.id}>
            {seasonLabel(s.id, s.starts_at)}
            {s.finalized ? " · Finalized" : s.phase === "scheduled" ? " · Scheduled"
              : (s.phase ? s.phase === "live" : s.id === board.active_season) ? " · Live" : " · Finalizing"}
          </option>
        ))}
      </select>
    </div>
  );
}
