"use client";

import { useReducedMotion } from "motion/react";
import { BorderBeam } from "@/components/ui/border-beam";
import {
  ArrowRightToLine,
  Award,
  BadgeCheck,
  BookOpen,
  Brain,
  BrainCircuit,
  Calculator,
  CalendarCheck,
  Castle,
  ChartLine,
  Check,
  CircleStar,
  Cog,
  CopyPlus,
  Crosshair,
  Crown,
  Diamond,
  Flag,
  Flame,
  FlameKindling,
  Gem,
  GraduationCap,
  Hexagon,
  Infinity,
  Landmark,
  LayoutGrid,
  Link2,
  ListOrdered,
  LockKeyhole,
  Medal,
  Moon,
  Mountain,
  Shield,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Spline,
  Star,
  Sword,
  Swords,
  Target,
  TrendingUp,
  Trophy,
  Zap,
} from "lucide-react";
import { achievementDefinitions, type AchievementId } from "@/features/progression/catalog";
import type { AchievementProgress } from "@/features/progression/rules";

const icons = {
  ArrowRightToLine,
  Award,
  BadgeCheck,
  BookOpen,
  Brain,
  BrainCircuit,
  Calculator,
  CalendarCheck,
  Castle,
  ChartLine,
  CircleStar,
  Cog,
  CopyPlus,
  Crosshair,
  Crown,
  Diamond,
  Flag,
  Flame,
  FlameKindling,
  Gem,
  GraduationCap,
  Hexagon,
  Infinity,
  Landmark,
  LayoutGrid,
  Link2,
  ListOrdered,
  Medal,
  Moon,
  Mountain,
  Shield,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Spline,
  Star,
  Sword,
  Swords,
  Target,
  TrendingUp,
  Trophy,
  Zap,
};

const rarityStyles = {
  Common: "border-slate-400/25 text-slate-300",
  Uncommon: "border-emerald-400/30 text-emerald-300",
  Rare: "border-sky-400/30 text-sky-300",
  Epic: "border-violet-400/35 text-violet-300",
  Legendary: "border-amber-300/40 text-amber-200",
};

export function AchievementCard({
  id,
  unlocked,
  progress,
  celebration = false,
}: {
  id: AchievementId;
  unlocked: boolean;
  progress?: AchievementProgress;
  celebration?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const badge = achievementDefinitions.find((entry) => entry.id === id);
  if (!badge) return null;
  const Icon = icons[badge.icon];
  const rarity = rarityStyles[badge.rarity];
  const pendingSeason = badge.category === "seasonal" && !unlocked;
  const value = progress
    ? Math.min(progress.value, badge.target)
    : 0;
  const rpMetric = badge.metric === "tier_rp" || badge.metric === "upset_rp";
  return (
    <article
      className={`relative h-full overflow-hidden achievement-card ${unlocked ? "is-unlocked" : ""}`}
      data-rarity={badge.rarity}
    >
      {celebration && reducedMotion === false && (
        <BorderBeam
          colorFrom="var(--color-victory)"
          colorTo="var(--color-victory)"
          duration={3}
          size={55}
          transition={{ repeat: 0 }}
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <span className={`achievement-emblem border ${rarity}`}>
          <Icon size={26} aria-hidden="true" />
        </span>
        <span className="achievement-status">
          {unlocked ? <Check size={14} aria-hidden="true" /> : <LockKeyhole size={14} aria-hidden="true" />}
          {unlocked ? "Unlocked" : badge.comingSoon ? "Coming Soon" : "Locked"}
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-sm font-semibold">{badge.name}</h3>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${rarity}`}>{badge.rarity}</span>
      </div>
      <p className="mt-2 text-xs leading-5 text-muted">{badge.description}</p>
      {pendingSeason && <p className="mt-2 text-xs text-muted">Awarded after official season results are confirmed.</p>}
      {!unlocked && !badge.comingSoon && progress && badge.target > 0 && (
        <div className="mt-3 text-xs tabular-nums text-muted">
          <p>
            {value.toLocaleString("en-US")}/{badge.target.toLocaleString("en-US")}{rpMetric ? " RP" : ""}
            {progress.accuracy !== undefined && ` · ${Math.floor(progress.accuracy * 10) / 10}% first-attempt accuracy`}
          </p>
          <progress
            className="mt-1 h-1.5 w-full accent-electric"
            aria-label={`${badge.name} progress`}
            value={value}
            max={badge.target}
          />
        </div>
      )}
      {badge.title && (
        <p className="achievement-title" aria-label={`Reward title: ${badge.title}`}>
          <Award size={14} aria-hidden="true" />
          {badge.title}
        </p>
      )}
    </article>
  );
}
