"use client";
import { useState } from "react";
import { RotateCcw, Timer } from "lucide-react";
import type { RematchRequest } from "@/features/battle/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ArenaReveal } from "@/components/motion/arena-reveal";
export function BattleRematch({
  request,
  playerId,
  pending,
  onDecision,
  serverNow,
}: {
  request: RematchRequest | null | undefined;
  playerId: string;
  pending: boolean;
  onDecision: (decision: "request" | "accept" | "decline") => void;
  serverNow?: number;
}) {
  const [open, setOpen] = useState(false);
  const incoming =
    request?.status === "requested" && request.opponent_id === playerId;
  const remaining =
    request && serverNow !== undefined
      ? Math.max(
          0,
          Math.ceil((Date.parse(request.expires_at) - serverNow) / 1000),
        )
      : null;
  const locallyExpired = remaining === 0 && request?.status === "requested";
  const decide = (decision: "accept" | "decline") => {
    if (pending || locallyExpired) return;
    onDecision(decision);
    setOpen(false);
  };
  const controls = (
    <div className="mt-4 flex flex-wrap gap-3">
      <Button
        type="button"
        disabled={pending || locallyExpired}
        onClick={() => decide("accept")}
        className="h-12"
      >
        ACCEPT
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={pending || locallyExpired}
        onClick={() => decide("decline")}
        className="h-12"
      >
        DECLINE
      </Button>
    </div>
  );
  return (
    <section
      className="mt-6 rounded-lg border border-line bg-background-secondary p-5"
      aria-label="Rematch"
    >
      {!request ? (
        <>
          <p className="arena-label text-electric">Rematch</p>
          <p className="mt-2 text-sm leading-6 text-muted">
            Play the same opponent again. Both players must agree.
          </p>
          <Button
            variant="outline"
            className="mt-4 h-12"
            type="button"
            disabled={pending}
            onClick={() => onDecision("request")}
          >
            <RotateCcw size={15} aria-hidden="true" />
            REMATCH
          </Button>
        </>
      ) : incoming && !locallyExpired ? (
        <ArenaReveal onceKey={`rematch:${request.source_match_id}`}>
          <p role="status" className="arena-label text-electric">
            REMATCH REQUESTED
          </p>
          <p className="mt-2 text-sm leading-6 text-muted">
            Your opponent wants another round. This request lasts 60 seconds.
          </p>
          {remaining !== null && (
            <p className="mt-3 flex items-center gap-2 text-xs tabular-nums text-warning">
              <Timer size={14} aria-hidden="true" />
              {remaining}s remaining
            </p>
          )}
          {controls}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button variant="ghost" type="button" className="mt-3">
                View request details
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Rematch requested</DialogTitle>
                <DialogDescription>
                  Accept to start a new match with this opponent. The previous
                  result remains saved.{" "}
                  {remaining === null
                    ? "Expires after 60 seconds."
                    : `${remaining}s remaining.`}
                </DialogDescription>
              </DialogHeader>
              {controls}
            </DialogContent>
          </Dialog>
        </ArenaReveal>
      ) : (
        <p role="status" className="text-sm leading-6 text-muted">
          {locallyExpired || request.status === "expired"
            ? "Rematch request expired. You can find a new opponent with Battle Again."
            : request.status === "requested"
              ? `Rematch requested · Waiting for your opponent. ${remaining === null ? "Expires after 60 seconds." : `${remaining}s remaining.`}`
              : request.status === "declined"
                ? "Rematch declined. You can find a new opponent with Battle Again."
                : "Rematch accepted · Restoring your new Battle…"}
        </p>
      )}
    </section>
  );
}
