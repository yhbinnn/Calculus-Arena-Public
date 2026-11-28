"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { animate, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/** Visible SSR content; animation is decorative and never gates game state. */
export function ArenaReveal({
  children,
  className,
  onceKey,
  delay = 0,
  direction = 0,
}: {
  children: ReactNode;
  className?: string;
  onceKey?: string;
  delay?: number;
  direction?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const played = useRef<string | null>(null);
  useEffect(() => {
    if (
      !ref.current ||
      reduced !== false ||
      played.current === (onceKey ?? "entrance")
    )
      return;
    played.current = onceKey ?? "entrance";
    if (onceKey) {
      try {
        if (sessionStorage.getItem(`arena:reveal:${onceKey}`)) return;
        sessionStorage.setItem(`arena:reveal:${onceKey}`, "seen");
      } catch {
        /* Storage restrictions must not affect the actual result. */
      }
    }
    const element = ref.current;
    const previousOpacity = element.style.opacity;
    const previousTransform = element.style.transform;
    const controls = animate(
      element,
      { opacity: [0.8, 1], x: [direction, 0], y: [direction ? 0 : 8, 0] },
      { duration: 0.28, delay, ease: "easeOut" },
    );
    return () => {
      controls.stop();
      element.style.opacity = previousOpacity;
      element.style.transform = previousTransform;
    };
  }, [onceKey, delay, direction, reduced]);
  return (
    <div ref={ref} className={cn("min-w-0", className)}>
      {children}
    </div>
  );
}
