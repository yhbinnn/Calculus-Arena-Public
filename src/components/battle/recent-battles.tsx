"use client";
import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRp } from "@/features/seasons/rules";
import type { MatchResult } from "@/features/battle/types";
import Link from "next/link";
import { TimeRecentMatches } from "@/components/time-attack/recent-matches";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
type RecentOpponent = {
  id: string;
  nickname: string;
  matchId: string;
  hasPhoto?: boolean;
};
type Entry = {
  id: string;
  completed_at: string | null;
  result: MatchResult | null;
};
export function RecentBattles({
  userId,
  singular = false,
  includeTimeHistory = true,
}: {
  userId: string;
  singular?: boolean;
  includeTimeHistory?: boolean;
}) {
  const [history, setHistory] = useState<Entry[] | null>(null);
  const [opponents, setOpponents] = useState<RecentOpponent[]>([]);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/battle?history=1", {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("History unavailable");
        const data = (await response.json()) as {
          history: Entry[];
          opponents?: RecentOpponent[];
        };
        setHistory(data.history);
        setError(false);
        setOpponents(data.opponents ?? []);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => abort.abort();
  }, [attempt]);
  return (
    <section
      aria-label={singular ? "Legacy battle archive" : "Legacy battle archive"}
      className="min-w-0"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">
          {singular ? "Recent Battle" : "Legacy Classic archive"}
        </h2>
        <span className="arena-label text-muted">Match history</span>
      </div>
      {error ? (
        <p role="status" className="mt-5 text-xs text-muted">
          History could not load.{" "}
          <button
            type="button"
            onClick={() => setAttempt((v) => v + 1)}
            className="underline"
          >
            Retry
          </button>
        </p>
      ) : history === null ? (
        <p role="status" className="mt-5 text-xs text-muted">
          Loading saved matches…
        </p>
      ) : history.length === 0 ? (
        <EmptyState
          icon={History}
          title="No legacy matches"
          description="Your completed Battles will appear here."
        />
      ) : (
        <ol className="mt-5 divide-y divide-line">
          {history.slice(0, singular ? 1 : 5).map((entry) => {
            const result = entry.result;
            const own = result?.players.find((p) => p.user_id === userId);
            const peer = result?.players.find((p) => p.user_id !== userId);
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm"
              >
                <span
                  className={`font-semibold ${result?.winner === userId ? "text-victory" : result?.winner === null ? "text-electric" : "text-defeat"}`}
                >
                  {!result
                    ? "Result unavailable"
                    : result.winner === null
                      ? "Draw"
                      : result?.winner === userId
                        ? "Victory"
                        : "Defeat"}
                </span>
                <span className="text-muted">
                  {own?.correct ?? "—"}/5 · Opponent {peer?.correct ?? "—"}/5
                </span>
                {own?.rating_before !== undefined &&
                  own?.rating_after !== undefined && (
                    <span className="font-mono text-xs">
                      Legacy career rating {own.rating_before} →{" "}
                      {own.rating_after}
                    </span>
                  )}
                {result?.ranked && (
                  <span className="text-xs text-electric">
                    {result.ranked.counted
                      ? result.ranked.players[userId]
                        ? `Season RP ${formatRp(result.ranked.players[userId]!.before)} → ${formatRp(result.ranked.players[userId]!.after)}`
                        : "RP change not recorded"
                      : `Not ranked · ${result.ranked.reason.replaceAll("_", " ")}`}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {opponents.length > 0 && (
        <div className="mt-6 border-t border-line pt-5">
          <h3 className="arena-label text-muted">RECENT OPPONENTS</h3>
          <ul className="mt-3 flex flex-wrap gap-3">
            {opponents
              .filter((p, i, all) => all.findIndex((q) => q.id === p.id) === i)
              .map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/profile/${p.id}`}
                    className="inline-flex min-h-11 items-center gap-3 rounded border border-line px-3 py-2 text-xs text-electric"
                  >
                    <ProfilePhoto
                      id={p.id}
                      name={p.nickname}
                      hasPhoto={!!p.hasPhoto}
                      size={32}
                    />
                    {p.nickname}
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      )}
      {includeTimeHistory && <TimeRecentMatches userId={userId} />}
    </section>
  );
}
