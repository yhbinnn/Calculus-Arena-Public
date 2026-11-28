"use client";
import { useEffect, useSyncExternalStore } from "react";
import { Popover } from "radix-ui";
import { SlidersHorizontal, Volume2, VolumeX } from "lucide-react";
import {
  productSound,
  silentSettings,
  type ProductSound,
} from "./sound-manager";
export function useProductSound() {
  return useSyncExternalStore(
    productSound.subscribe,
    productSound.getSnapshot,
    () => silentSettings,
  );
}
/** One delegated listener covers server-rendered navigation, controls and portals. */
export function InterfaceSounds() {
  useEffect(() => {
    productSound.initialize();
    const inside = (target: Element) =>
      !!target.closest(
        ".authenticated-client,.combat-viewport,.combat-confirm,.sound-settings",
      ) ||
      (!!document.querySelector(".authenticated-client") &&
        !!target.closest('[data-slot="dialog-content"]'));
    const click = (event: MouseEvent) => {
      if (
        !event.isTrusted ||
        !(event.target instanceof Element) ||
        !inside(event.target)
      )
        return;
      const target = event.target.closest<HTMLElement>(
        'button,a[href],summary,[role="tab"]',
      );
      if (
        !target ||
        target.closest("[data-sound-control], [inert]") ||
        target.matches(':disabled,[aria-disabled="true"]') ||
        target.closest(".combat-item-slot")
      )
        return;
      const cue: ProductSound = target.matches("a")
        ? "navigate"
        : target.matches('[role="tab"],[aria-pressed]')
          ? "select"
          : target.matches('[type="submit"],.combat-lock-button')
            ? "confirm"
            : "press";
      void productSound.gesture(cue);
    };
    const change = (event: Event) => {
      if (
        !event.isTrusted ||
        !(event.target instanceof Element) ||
        !inside(event.target) ||
        event.target.closest("[data-sound-control]")
      )
        return;
      if (
        event.target.matches(
          'select,input[type="radio"],input[type="checkbox"]',
        ) &&
        !event.target.matches(":disabled")
      )
        void productSound.gesture("select");
    };
    const hide = () => {
      if (document.visibilityState !== "visible") productSound.stop();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("change", change, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("change", change, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  return null;
}
export function SoundControls() {
  const { enabled, volume } = useProductSound();
  const audible = enabled && volume > 0;
  return (
    <div className="sound-controls" data-sound-control>
      <button
        type="button"
        className="sound-toggle"
        aria-label={`Sound ${audible ? "on" : "off"}`}
        aria-pressed={audible}
        onClick={() => {
          void productSound.setEnabled(!audible).then(() => {
            if (!audible) productSound.play("confirm");
          });
        }}
      >
        {audible ? (
          <Volume2 size={17} aria-hidden="true" />
        ) : (
          <VolumeX size={17} aria-hidden="true" />
        )}
      </button>
      {enabled && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="sound-settings-trigger"
              aria-label="Sound volume"
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="sound-settings"
              sideOffset={10}
              align="end"
              collisionPadding={16}
              data-sound-control
            >
              <label>
                <span>
                  Volume <output>{Math.round(volume * 100)}%</output>
                </span>
                <input
                  aria-label="Sound volume"
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={Math.round(volume * 100)}
                  onChange={(e) =>
                    productSound.setVolume(Number(e.target.value) / 100)
                  }
                  onPointerUp={() => {
                    void productSound.gesture("select");
                  }}
                  onKeyUp={(e) => {
                    if (e.key.startsWith("Arrow"))
                      void productSound.gesture("select");
                  }}
                />
              </label>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
export function ResultSound({
  id,
  outcome,
  fresh,
  replayable = false,
}: {
  id: string;
  outcome: "victory" | "defeat" | "draw" | null;
  fresh: boolean;
  replayable?: boolean;
}) {
  useEffect(() => {
    const timer = setTimeout(() => {
      if (outcome && fresh) {
        if (replayable) productSound.play(outcome, 10);
        else productSound.playResult(id, outcome);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [id, outcome, fresh, replayable]);
  return null;
}
