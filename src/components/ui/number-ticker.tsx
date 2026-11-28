"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";
// Magic UI Number Ticker (MIT); see docs/licenses/Magic-UI-MIT.txt.
import {
  useInView,
  useMotionValue,
  useSpring,
  useReducedMotion,
} from "motion/react";

import { cn } from "@/lib/utils";

interface NumberTickerProps extends ComponentPropsWithoutRef<"span"> {
  value: number;
  animationKey?: string;
  startValue?: number;
  direction?: "up" | "down";
  delay?: number;
  decimalPlaces?: number;
}

export function NumberTicker({
  value,
  animationKey,
  startValue = 0,
  direction = "up",
  delay = 0,
  className,
  decimalPlaces = 0,
  ...props
}: NumberTickerProps) {
  const reduced = useReducedMotion();
  const target = direction === "down" ? startValue : value;
  const format = (n: number) =>
    Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimalPlaces,
      maximumFractionDigits: decimalPlaces,
    }).format(n);
  const ref = useRef<HTMLSpanElement>(null);
  const motionValue = useMotionValue(direction === "down" ? value : startValue);
  const springValue = useSpring(motionValue, {
    damping: 36,
    stiffness: 180,
  });
  const isInView = useInView(ref, { once: true, margin: "0px" });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const element = ref.current;
    if (reduced !== false) return;
    if (isInView) {
      if (animationKey) {
        try {
          if (sessionStorage.getItem(`arena:ticker:${animationKey}`)) return;
          sessionStorage.setItem(`arena:ticker:${animationKey}`, "seen");
        } catch {
          return;
        }
      }
      timer = setTimeout(() => {
        motionValue.set(direction === "down" ? startValue : value);
      }, delay * 1000);
    }
    return () => {
      if (timer !== null) clearTimeout(timer);
      springValue.stop();
      if (element)
        element.textContent = Intl.NumberFormat("en-US", {
          minimumFractionDigits: decimalPlaces,
          maximumFractionDigits: decimalPlaces,
        }).format(target);
    };
  }, [
    motionValue,
    springValue,
    isInView,
    delay,
    value,
    direction,
    startValue,
    animationKey,
    reduced,
    target,
    decimalPlaces,
  ]);

  useEffect(
    () =>
      springValue.on("change", (latest) => {
        if (ref.current) {
          ref.current.textContent = Intl.NumberFormat("en-US", {
            minimumFractionDigits: decimalPlaces,
            maximumFractionDigits: decimalPlaces,
          }).format(Number(latest.toFixed(decimalPlaces)));
        }
      }),
    [springValue, decimalPlaces],
  );

  return (
    <span
      ref={ref}
      className={cn("inline-block tabular-nums", className)}
      {...props}
    >
      {format(target)}
    </span>
  );
}
