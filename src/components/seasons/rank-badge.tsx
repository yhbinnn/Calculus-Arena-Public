import { Crown, Gem, Hexagon, Shield, ShieldHalf, ShieldQuestionMark, Sparkles } from "lucide-react";
import type { RankTier } from "@/features/seasons/tiers";
import styles from "./rank-badge.module.css";

const emblems = {
  bronze: Shield,
  silver: ShieldHalf,
  gold: Sparkles,
  platinum: Hexagon,
  diamond: Gem,
  master: Crown,
  unranked: ShieldQuestionMark,
};

export function RankBadge({ tier, large = false }: { tier?: RankTier; large?: boolean }) {
  const id = tier?.id ?? "unranked";
  const Emblem = emblems[id];
  return (
    <span className={styles.badge} data-tier={id} data-large={large || undefined}>
      <span className={styles.emblem}>
        <Emblem size={large ? 20 : 13} strokeWidth={1.8} aria-hidden="true" />
      </span>
      {tier?.name ?? "Unranked"}
    </span>
  );
}
