"use client";
import { displayRp } from "@/features/seasons/rules";
import { NumberTicker } from "@/components/ui/number-ticker";
export function RatingDisplay({
  before,
  after,
  matchId,
  label = "RATING UPDATE",
  unit = "RP",
  seasonal = false,
}: {
  before: number;
  after: number;
  matchId?: string;
  label?: string;
  unit?: string;
  seasonal?: boolean;
}) {
  const start = seasonal ? displayRp(before) : before;
  const end = seasonal ? displayRp(after) : after;
  const delta = end - start;
  const change = `${delta >= 0 ? "+" : ""}${delta.toLocaleString("en-US")}`;
  return (
    <div>
      <p className="arena-label text-muted">{label}</p>
      <p className="mt-3 text-2xl font-semibold tabular-nums">
        <span className="sr-only">
          {seasonal ? start.toLocaleString("en-US") : start} to{" "}
          {seasonal ? end.toLocaleString("en-US") : end}, change {change}
        </span>
        <span aria-hidden="true">
          <span className="text-muted">{start.toLocaleString("en-US")}</span>
          <span className="mx-3 text-subtle">→</span>
          <NumberTicker
            value={end}
            startValue={start}
            animationKey={matchId ? `${matchId}:rating` : undefined}
          />
        </span>
      </p>
      <p
        className={`mt-2 text-sm font-semibold tabular-nums ${delta > 0 ? "text-victory" : delta < 0 ? "text-defeat" : "text-muted"}`}
      >
        {change} {unit}
      </p>
    </div>
  );
}
