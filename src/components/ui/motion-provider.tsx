"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/** Shared presentation settings; game state and timing remain outside Motion. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.18 }}>
      {children}
    </MotionConfig>
  );
}
