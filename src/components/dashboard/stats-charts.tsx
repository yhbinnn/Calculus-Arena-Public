import { useId } from "react";
import { displayRp, formatRp } from "@/features/seasons/rules";
import {
  accuracyPercent,
  type Outcomes,
  type UnitAccuracy,
} from "@/features/stats/ranked-stats";
import styles from "./stats.module.css";

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "Asia/Seoul",
});

export function RatingChart({ points }: { points: { label: string; value: number }[] }) {
  const gradient = useId();
  const values = points.map((point) => displayRp(point.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = Math.max(50, Math.ceil((max - min) / 150) * 50);
  const lower = Math.floor(min / step) * step - step;
  const upper = Math.ceil(max / step) * step + step;
  const ticks = Array.from({ length: 4 }, (_, index) => upper - (upper - lower) * index / 3);
  const coordinates = values.map((value, index) => ({
    x: 100 * index / (values.length - 1),
    y: 100 * (upper - value) / (upper - lower),
  }));
  const line = coordinates.map(({ x, y }) => `${x},${y}`).join(" ");
  const latest = coordinates.at(-1)!;
  return (
    <div className={styles.ratingChart}>
      <div className={styles.ratingPlot}>
        <div className={styles.axis} aria-hidden="true">
          {ticks.map((tick) => <span key={tick}>{Math.round(tick).toLocaleString("en-US")}</span>)}
        </div>
        <div className={styles.plot}>
          <svg
            role="img"
            aria-label={`Season RP by match, from ${formatRp(points[0]!.value)} to ${formatRp(points.at(-1)!.value)} RP`}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
                <stop stopColor="var(--stats-teal)" stopOpacity=".27" />
                <stop offset="1" stopColor="var(--stats-teal)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0, 100 / 3, 200 / 3, 100].map((y) => (
              <line className={styles.gridline} key={y} x1="0" x2="100" y1={y} y2={y} vectorEffect="non-scaling-stroke" />
            ))}
            <polygon points={`0,100 ${line} 100,100`} fill={`url(#${gradient})`} />
            <polyline className={styles.ratingLine} points={line} vectorEffect="non-scaling-stroke" />
          </svg>
          <span className={styles.latestPoint} style={{ top: `${latest.y}%` }} aria-hidden="true" />
        </div>
      </div>
      <div className={styles.chartDates}>
        <span>{shortDate.format(new Date(points[1]!.label))}</span>
        <span>{points.length - 1} {points.length === 2 ? "match" : "matches"}</span>
        <span>{shortDate.format(new Date(points.at(-1)!.label))}</span>
      </div>
    </div>
  );
}

export function WinRateChart({ wins, losses, draws, matches }: Outcomes) {
  const winEnd = wins / matches * 100;
  const lossEnd = (wins + losses) / matches * 100;
  const background = `conic-gradient(var(--stats-win) 0% ${winEnd}%, var(--stats-loss) ${winEnd}% ${lossEnd}%, var(--stats-draw) ${lossEnd}% 100%)`;
  return (
    <div className={styles.winChart}>
      <div className={styles.donut} style={{ background }} role="img" aria-label={`${Math.round(winEnd)} percent win rate over ${matches} ranked matches`}>
        <div aria-hidden="true" className={styles.donutCenter}>
          <strong>{Math.round(winEnd)}<small>%</small></strong>
          <span>{matches} {matches === 1 ? "match" : "matches"}</span>
        </div>
      </div>
      <dl className={styles.outcomes}>
        {[[wins, "Wins", "win"], [losses, "Losses", "loss"], [draws, "Draws", "draw"]].map(([value, label, tone]) => (
          <div key={label} data-tone={tone}>
            <dt><span aria-hidden="true" />{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function UnitAccuracyChart({ units }: { units: UnitAccuracy[] }) {
  const center = 100;
  const radius = 63;
  const pointAt = (index: number, fraction: number) => {
    const angle = index * 2 * Math.PI / units.length - Math.PI / 2;
    return {
      x: center + Math.cos(angle) * radius * fraction,
      y: center + Math.sin(angle) * radius * fraction,
    };
  };
  const polygonAt = (fraction: number) => units.map((_, index) => {
    const { x, y } = pointAt(index, fraction);
    return `${x},${y}`;
  }).join(" ");
  const points = units.map((unit, index) => pointAt(index, unit.correct / unit.attempted));
  return (
    <>
      {units.length >= 3 && (
        <svg className={styles.radar} viewBox="0 0 200 200" role="img" aria-label="Answer accuracy by unit on a 0 to 100 percent scale">
          {[.25, .5, .75, 1].map((fraction) => <polygon className={styles.radarGrid} key={fraction} points={polygonAt(fraction)} />)}
          {units.map(({ unit }, index) => {
            const edge = pointAt(index, 1);
            const label = pointAt(index, 1.31);
            return (
              <g key={unit}>
                <line className={styles.radarGrid} x1={center} y1={center} x2={edge.x} y2={edge.y} />
                <text x={label.x} y={label.y} dominantBaseline="central" textAnchor="middle">U{unit}</text>
              </g>
            );
          })}
          <polygon className={styles.radarArea} points={points.map(({ x, y }) => `${x},${y}`).join(" ")} />
          {points.map(({ x, y }, index) => <circle key={units[index]!.unit} cx={x} cy={y} r="2.8" />)}
        </svg>
      )}
      <dl className={styles.unitValues}>
        {units.map((unit) => (
          <div key={unit.unit}>
            <dt>Unit {unit.unit}</dt>
            <dd><strong>{accuracyPercent(unit)}%</strong> <span>{unit.correct}/{unit.attempted}</span></dd>
          </div>
        ))}
      </dl>
    </>
  );
}
