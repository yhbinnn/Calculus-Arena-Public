import { visibleMatchRp } from "@/features/seasons/rules";
import type { SeasonSummary } from "@/features/seasons/types";
import type { TimeMatch } from "@/features/time-attack/types";

export type StatsMatch = Pick<TimeMatch, "id" | "unit_scope" | "finalized_at" | "result">;
export type Outcomes = { wins: number; losses: number; draws: number; matches: number };
export type Accuracy = { correct: number; attempted: number };
export type UnitAccuracy = Accuracy & { unit: number };

export function getRankedStats(matches: StatsMatch[], userId: string, season?: SeasonSummary) {
  const recent = matches.flatMap((match) => {
    const result = match.result;
    if (!match.finalized_at || !result?.ranked || !result.ranked.counted) return [];
    const own = result.players.find((player) => player.user_id === userId);
    if (!own) return [];
    const opponent = result.players.find((player) => player.user_id !== userId);
    const rp = season && visibleMatchRp(result.ranked, userId, season);
    return [{
      id: match.id,
      date: match.finalized_at,
      seasonId: result.ranked.season_id,
      unit: match.unit_scope ?? null,
      outcome: result.winner === userId ? "Victory" as const
        : result.winner ? "Defeat" as const : "Draw" as const,
      own,
      opponentScore: opponent?.score,
      rp,
    }];
  });

  const position = season?.position;
  const expected = position?.matches ?? season?.placementMatches;
  // Standings define the current season's counted games, including after a reset.
  const current = recent
    .filter((match) => match.seasonId === season?.season.id)
    .slice(0, expected);
  const fullSeason = expected !== undefined && current.length === expected;
  const chartMatches = current.slice(0, 30).reverse();
  const rpSeries = chartMatches.map((match) => match.rp);
  const hasRpSeries = Boolean(position && rpSeries.length &&
    rpSeries.at(-1)?.after === position.rp &&
    rpSeries.every((rp, index) => rp && (index === 0 || rp.before === rpSeries[index - 1]?.after)));
  const firstRp = rpSeries[0];
  const trend = hasRpSeries && firstRp
    ? [
        { label: "Before first plotted match", value: firstRp.before },
        ...chartMatches.flatMap((match) => match.rp ? [{ label: match.date, value: match.rp.after }] : []),
      ]
    : [];

  const accuracy: Accuracy = { correct: 0, attempted: 0 };
  const units = new Map<number, UnitAccuracy>();
  let streak = 0;
  let bestStreak = 0;
  // Each snapshot has total correct and attempted answers. Mixed-unit games
  // contribute to overall accuracy but have no per-unit breakdown.
  for (const match of current.toReversed()) {
    streak = match.outcome === "Victory" ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    if (!match.own.attempted) continue;
    accuracy.correct += match.own.correct;
    accuracy.attempted += match.own.attempted;
    if (match.unit === null) continue;
    const unit = units.get(match.unit) ?? { unit: match.unit, correct: 0, attempted: 0 };
    unit.correct += match.own.correct;
    unit.attempted += match.own.attempted;
    units.set(match.unit, unit);
  }

  const outcomes: Outcomes | undefined = position ?? (fullSeason ? {
    matches: current.length,
    wins: current.filter((match) => match.outcome === "Victory").length,
    losses: current.filter((match) => match.outcome === "Defeat").length,
    draws: current.filter((match) => match.outcome === "Draw").length,
  } : undefined);
  const seasonRp = current.flatMap((match) => match.rp ? [match.rp.before, match.rp.after] : []);
  return {
    recent: recent.slice(0, 8),
    outcomes,
    trend,
    accuracy: fullSeason && accuracy.attempted ? accuracy : undefined,
    units: fullSeason ? [...units.values()].sort((a, b) => a.unit - b.unit) : [],
    peakRp: fullSeason && current.length && current.every((match) => match.rp)
      ? Math.max(...seasonRp) : undefined,
    bestStreak: fullSeason && current.length ? bestStreak : undefined,
  };
}

export function accuracyPercent({ correct, attempted }: Accuracy) {
  return Math.round(correct / attempted * 100);
}
