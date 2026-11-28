"use client";
import { useEffect, useRef, useState } from "react";
import { advanceFeedback, emptyFeedback, prominentNotice } from "./feedback";
import type { TimeSnapshot } from "./types";
import { productSound } from "@/components/audio/sound-manager";
import { useProductSound } from "@/components/audio/sound-controls";
export function useBattleFeedback(
  snapshot: TimeSnapshot,
  playerId: string,
  now: number,
) {
  const [state, setState] = useState(emptyFeedback);
  const { enabled: sound } = useProductSound();
  const played = useRef(new Set<string>());
  useEffect(() => {
    const timer = setTimeout(
      () => setState((prev) => advanceFeedback(prev, snapshot, playerId, now)),
      0,
    );
    return () => clearTimeout(timer);
  }, [snapshot, playerId, now]);
  useEffect(() => {
    const fresh = state.notices.filter((n) => !played.current.has(n.id));
    for (const n of fresh) played.current.add(n.id);
    if (played.current.size > 256)
      played.current = new Set(state.notices.map((n) => n.id));
    const cue = prominentNotice(fresh, now) ?? fresh.at(-1);
    if (!sound || !cue?.sound || now - cue.at > 1200) return;
    productSound.play(
      cue.sound === "used" && cue.item && cue.item !== "freeze" && cue.item !== "double_points" ? cue.item : cue.sound,
      cue.priority,
    );
  }, [state, sound, now]);
  const toggleSound = () => {
    void productSound.setEnabled(!sound);
  };
  return { notices: state.notices, banner: state.banner?.notice, sound, toggleSound };
}
