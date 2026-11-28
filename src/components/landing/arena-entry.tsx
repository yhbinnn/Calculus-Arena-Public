"use client";
import Link from "next/link";
import { ArrowRight, Swords } from "lucide-react";
import { Button } from "@/components/ui/button";
import { productSound } from "@/components/audio/sound-manager";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function ArenaEntry() {
  return (
    <div className="landing-actions">
      <Link
        href="/login"
        className="button-link landing-primary"
        onClick={() => {
          void productSound.gesture("navigate");
        }}
      >
        <Swords size={18} aria-hidden="true" />
        Enter Arena
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
      <Dialog>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            className="landing-secondary"
            onClick={() => {
              void productSound.gesture("press");
            }}
          >
            How to Play
          </Button>
        </DialogTrigger>
        <DialogContent className="landing-guide">
          <DialogHeader>
            <DialogTitle>How to play</DialogTitle>
            <DialogDescription>
              Item Battle. Ranked 1v1.
            </DialogDescription>
          </DialogHeader>
          <ol className="landing-guide-steps">
            <li>
              <strong>Sign in</strong>
              <p>Use your Google account.</p>
            </li>
            <li>
              <strong>Set up your match</strong>
              <p>Choose a mode, question pool, and match length.</p>
            </li>
            <li>
              <strong>Lock your answers</strong>
              <p>
                Answer before time runs out. In Item Battle, use your available
                items.
              </p>
            </li>
            <li>
              <strong>See your results</strong>
              <p>The higher score wins. Results appear when the match ends.</p>
            </li>
          </ol>
        </DialogContent>
      </Dialog>
    </div>
  );
}
