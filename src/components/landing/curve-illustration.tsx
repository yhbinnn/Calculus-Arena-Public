import { ArrowUpRight, Crosshair } from "lucide-react";

export function CurveIllustration() {
  return (
    <div className="curve-card relative isolate overflow-hidden rounded-[10px] border border-line bg-surface">
      <div className="relative z-10 flex items-center justify-between border-b border-line px-6 py-5">
        <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          <Crosshair size={14} className="text-accent" aria-hidden="true" />{" "}
          PRECISION // THE COMPETITIVE EDGE
        </span>
        <span className="font-mono text-[10px] text-muted">FIG. 01</span>
      </div>
      <div className="relative px-6 pt-7">
        <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
          ANALYZE THE CURVE. FIND THE EDGE.
        </p>
        <p className="mt-3 font-serif text-3xl italic text-foreground">
          f(x) = x²
        </p>
      </div>
      <svg
        viewBox="0 0 520 315"
        role="img"
        aria-labelledby="curve-title curve-description"
        className="relative w-full"
      >
        <title id="curve-title">A parabola and its tangent</title>
        <desc id="curve-description">
          The graph of y equals x squared, with a tangent touching the curve at
          the point one, one. Its slope is two.
        </desc>
        <defs>
          <pattern
            id="grid"
            width="40"
            height="40"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 40 0 L 0 0 0 40"
              fill="none"
              stroke="#ffffff"
              strokeOpacity=".055"
            />
          </pattern>
          <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--color-electric)" stopOpacity=".13" />
            <stop
              offset="1"
              stopColor="var(--color-electric)"
              stopOpacity="0"
            />
          </linearGradient>
        </defs>
        <rect width="520" height="315" fill="url(#grid)" />
        <path d="M130 10 Q290 490 450 10 L450 250 H130 Z" fill="url(#area)" />
        <path
          d="M42 250 H490 M290 22 V286"
          stroke="var(--color-line)"
          strokeWidth="1"
        />
        <path
          d="m484 246 6 4-6 4 M286 28l4-6 4 6"
          fill="none"
          stroke="var(--color-line)"
        />
        <path
          d="M130 10 Q290 490 450 10"
          fill="none"
          stroke="var(--color-electric)"
          strokeWidth="3"
        />
        <path
          d="M290 310 460 55"
          fill="none"
          stroke="var(--color-muted)"
          strokeWidth="1.5"
          strokeDasharray="5 6"
        />
        <path
          d="M370 190 V250 M290 190 H370"
          stroke="var(--color-electric)"
          strokeOpacity=".35"
          strokeDasharray="3 5"
        />
        <circle
          cx="370"
          cy="190"
          r="16"
          fill="var(--color-electric)"
          fillOpacity=".09"
        />
        <circle cx="370" cy="190" r="5" fill="var(--color-electric)" />
        <g fill="var(--color-muted)" fontFamily="monospace" fontSize="11">
          <text x="279" y="266">
            0
          </text>
          <text x="367" y="268">
            1
          </text>
          <text x="275" y="194">
            1
          </text>
          <text x="486" y="270">
            x
          </text>
          <text x="302" y="30">
            y
          </text>
        </g>
        <g transform="translate(390 155)">
          <rect
            width="96"
            height="28"
            rx="5"
            fill="var(--color-elevated)"
            stroke="var(--color-line)"
          />
          <text
            x="12"
            y="18"
            fill="var(--color-electric)"
            fontFamily="monospace"
            fontSize="11"
          >
            f′(1) = 2
          </text>
        </g>
      </svg>
      <div className="relative flex items-center justify-between border-t border-line px-6 py-5">
        <div>
          <p className="text-sm font-medium">Find your tangent.</p>
          <p className="mt-1 text-xs text-muted">
            Turn understanding into your edge.
          </p>
        </div>
        <ArrowUpRight className="text-accent" size={24} aria-hidden="true" />
      </div>
    </div>
  );
}
