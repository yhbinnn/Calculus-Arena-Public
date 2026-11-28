"use client";
import { useEffect, useState } from "react";
import type { SeasonSummary } from "@/features/seasons/types";
import { formatPlacements, formatRp, formatRpChange, visibleMatchRp } from "@/features/seasons/rules";
import type { TimeMatch } from "@/features/time-attack/types";
import { unitScopeLabel } from "@/features/time-attack/unit-scope";

export function TimeMatchHistory({
  matches,
  userId,
  season,
}: {
  matches: TimeMatch[];
  userId: string;
  season?: SeasonSummary;
}) {
  return matches.length === 0 ? (
    <p className="account-empty">No completed battles recorded.</p>
  ) : (
    <ol className="match-history-list">
      {matches.map((match) => {
        const result = match.result;
        const own = result?.players.find((p) => p.user_id === userId);
        const peer = result?.players.find((p) => p.user_id !== userId);
        const ranked = result?.ranked || null;
        const rp = visibleMatchRp(ranked, userId, season);
        const placementMatches = ranked?.placements?.[userId] ??
          (season && !season.position && ranked?.season_id === season.season.id
            ? season.placementMatches ?? 0
            : undefined);
        const outcome =
          match.status === "cancelled"
            ? "Cancelled"
            : !result
              ? "Result unavailable"
              : result.winner === userId
                ? "Victory"
                : result.winner
                  ? "Defeat"
                  : "Draw";
        const tone =
          outcome === "Victory"
            ? "win"
            : outcome === "Defeat"
              ? "loss"
              : "neutral";
        const change = rp ? rp.after - rp.before : null;
        return (
          <li key={match.id}>
            <div className="match-history-heading">
              <strong>
                {match.mode === "items" ? "Item battle" : "Normal battle"}
              </strong>
              <span className={`match-outcome stat-${tone}`}>{outcome}</span>
            </div>
            <p className="account-caption">
              {unitScopeLabel(match.unit_scope)} · {Math.floor(match.duration_seconds / 60)}m {match.duration_seconds % 60}s ·{" "}
              <time dateTime={match.finalized_at ?? match.created_at}>
                {new Intl.DateTimeFormat("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                  timeZone: "Asia/Seoul",
                }).format(
                  new Date(match.finalized_at ?? match.created_at),
                )}{" "}
                KST
              </time>
            </p>
            <div className="match-history-result">
              <span>
                Score{" "}
                <strong>
                  {own?.score ?? "—"} : {peer?.score ?? "—"}
                </strong>
              </span>
              <span
                className={
                  change !== null && change !== 0
                    ? `stat-${change > 0 ? "win" : "loss"}`
                    : undefined
                }
              >
                {change !== null
                  ? `${formatRpChange(change)} RP`
                  : ranked?.counted
                    ? placementMatches !== undefined
                      ? `Unranked · ${formatPlacements(placementMatches, ranked.placement_target ?? season?.season.ranking_rules.placement_matches)}`
                      : "RP change not recorded"
                    : ranked
                      ? `Not ranked · ${ranked.reason.replaceAll("_", " ")}`
                      : "Archived · RP not recorded"}
              </span>
            </div>
            <p className="account-caption">
              {own
                ? `${own.correct}/${own.attempted} correct · ${own.xp_earned === undefined ? "XP not recorded" : `+${own.xp_earned} XP`}`
                : "Player result not recorded"}
              {rp ? ` · Season RP ${formatRp(rp.before)} → ${formatRp(rp.after)}` : ""}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function TimeRecentMatches({ userId, season }: { userId: string; season?: SeasonSummary }) {
  const [matches, setMatches] = useState<TimeMatch[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/time-attack?history=1", {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("History unavailable");
        const body = (await response.json()) as { history: TimeMatch[] };
        setMatches(body.history);
        setFailed(false);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [attempt]);
  return (
    <section aria-label="Recent ranked matches" className="time-match-history">
      <h2>Recent Normal &amp; Item battles</h2>
      {failed ? (
        <p role="status" className="account-empty">
          Battle history is temporarily unavailable.{" "}
          <button
            type="button"
            className="account-inline-link"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </p>
      ) : matches === null ? (
        <p role="status" className="account-empty">
          Loading battle history…
        </p>
      ) : (
        <TimeMatchHistory matches={matches} userId={userId} season={season} />
      )}
    </section>
  );
}
