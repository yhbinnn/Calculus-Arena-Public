"use client";
import "./arena.css";
import type { ReactNode } from "react";
import { Dialog } from "radix-ui";
import { MotionProvider } from "@/components/ui/motion-provider";
/** Presentation portal only. The live session hook stays mounted in its original owner. */
export function ArenaViewport({
  children,
  label,
  reviewControls,
  description = "Competitive calculus arena. Question and item controls remain in view. Use the Leave control to leave a match.",
}: {
  children: ReactNode;
  label: string;
  reviewControls?: ReactNode;
  description?: string;
}) {
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Overlay className="combat-backdrop" />
        <Dialog.Content
          className="combat-viewport"
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          <Dialog.Description className="sr-only">
            {description}
          </Dialog.Description>
          <MotionProvider>
            {reviewControls && (
              <div className="combat-review-tools">{reviewControls}</div>
            )}
            {children}
          </MotionProvider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
