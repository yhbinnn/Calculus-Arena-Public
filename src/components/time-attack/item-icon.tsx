import {
  Contrast,
  Zap,
  Percent,
  Shield,
  Shuffle,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import type { ItemType } from "@/features/time-attack/rules";
export const itemIcons: Record<ItemType, LucideIcon> = {
  blackout: Contrast,
  shuffle: Shuffle,
  shield: Shield,
  reflect: Undo2,
  freeze: Undo2,
  double_points: Zap,
  fifty_fifty: Percent,
};
