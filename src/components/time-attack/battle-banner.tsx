import { Flame, Shield, Zap } from "lucide-react";
import type { BattleNotice } from "@/features/time-attack/feedback";
import { itemIcons } from "./item-icon";
import styles from "./battle-layout.module.css";

export function BattleBanner({ notice }: { notice?: BattleNotice }) {
  const Icon = notice?.milestone ? Flame
    : notice?.sound === "blocked" ? Shield
      : notice?.item ? itemIcons[notice.item] : Zap;

  return (
    <div className={styles.bannerSlot} role="status" aria-atomic="true">
      {notice && (
        <div key={notice.id} className={styles.battleBanner} data-tone={notice.tone}>
          <Icon size={24} aria-hidden="true" />
          <div>
            <strong>{notice.title}</strong>
            <span>{notice.detail}</span>
          </div>
        </div>
      )}
    </div>
  );
}
