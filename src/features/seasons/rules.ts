import type { RankedResult, SeasonSummary } from "./types";

/** Presentation/reference math only; PostgreSQL remains the RP authority. */
export function seasonIdAt(date: Date): string {
  return `${new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 7)}-01`;
}
export function isSeasonId(value: unknown): value is string {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function seasonLabel(id: string, startsAt?: string): string {
  if (!isSeasonId(id)) return "Ranked season";
  if (!id.endsWith("-01")) {
    if (!startsAt) return `Official Season · ${id}`;
    const start = new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeZone: "Asia/Seoul",
    }).format(new Date(startsAt));
    return `Official Season · ${start}`;
  }
  return `${new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "Asia/Seoul" }).format(new Date(`${id}T00:00:00+09:00`))} Season`;
}
export function seasonBounds(id: string) {
  if (!isSeasonId(id) || !id.endsWith("-01")) throw new Error("Invalid monthly season");
  const [year, month] = id.split("-").map(Number);
  return {
    start: new Date(Date.UTC(year!, month! - 1, 1, -9)),
    end: new Date(Date.UTC(year!, month!, 1, -9)),
  };
}

export function parseSeasonKst(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const [date, time] = value.split("T");
  if (!isSeasonId(date) || !time || !/^\d{2}:\d{2}(?::\d{2})?$/.test(time)) return null;
  if (value !== `${date}T${time}` || Number(time.slice(0, 2)) > 23) return null;
  const instant = new Date(`${value}+09:00`);
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : null;
}

export function seasonKstInput(instant: string): string {
  return new Date(Date.parse(instant) + 9 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

export function validateSeasonDates(startValue: unknown, endValue: unknown, now: number):
  { error: string } | { start: string; end: string } {
  const start = parseSeasonKst(startValue);
  const end = parseSeasonKst(endValue);
  if (!start || !end) return { error: "Enter a valid start and end date in KST." };
  if (start >= end) return { error: "End (KST) must be later than Start (KST)." };
  if (Date.parse(start) <= now) {
    const entered = seasonKstInput(start).replace("T", " ");
    const current = seasonKstInput(new Date(now).toISOString()).replace("T", " ");
    return { error: `Start ${entered} KST has already passed. The current time is ${current} KST. Choose a later start.` };
  }
  return { start, end };
}

export function seasonCsvFilename(id: string): string {
  return `calculus-arena-${id.endsWith("-01") ? id.slice(0, 7) : id}.csv`;
}
export function eloDelta(
  own: number,
  opponent: number,
  score: 0 | 0.5 | 1,
  k = 24,
) {
  const raw = k * (score - 1 / (1 + 10 ** ((opponent - own) / 400)));
  const rounded = Math.round(Math.abs(raw));
  return rounded === 0 ? 0 : Math.sign(raw) * rounded;
}

/** Convert internal Elo only at display or export boundaries. */
export const displayRp = (elo: number) => elo * 10;
export const formatRp = (elo: number) => displayRp(elo).toLocaleString("en-US");
export const formatRpChange = (elo: number) => `${elo >= 0 ? "+" : ""}${formatRp(elo)}`;

export const placementMatchesRequired = 5;

export function formatPlacements(completed: number | undefined, required = placementMatchesRequired) {
  return `${Math.min(completed ?? 0, required)}/${required} placements`;
}

export function visibleMatchRp(
  result: RankedResult | null | undefined,
  userId: string,
  season?: SeasonSummary,
) {
  if (season && !season.position && result?.season_id === season.season.id) return;
  return result?.counted ? result.players[userId] : undefined;
}
