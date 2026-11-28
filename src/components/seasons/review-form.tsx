"use client";
import { useActionState, useState } from "react";
import {
  reviewSeason,
  type SeasonActionState,
} from "@/features/seasons/actions";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";

export function ScheduleDateFields({ earliestStart, initialStart = "", initialEnd = "" }: {
  earliestStart?: string;
  initialStart?: string;
  initialEnd?: string;
}) {
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-xs text-muted">
        Start (KST)
        <input className="text-field mt-2" name="starts_at" type="datetime-local" step={1} required
          min={earliestStart} value={start} onChange={(event) => setStart(event.target.value)} />
      </label>
      <label className="block text-xs text-muted">
        End (KST)
        <input className="text-field mt-2" name="ends_at" type="datetime-local" step={1} required
          min={start || earliestStart} value={end} onChange={(event) => setEnd(event.target.value)} />
      </label>
    </div>
  );
}

export function ReviewForm({
  kind,
  season,
  userId,
  children,
  disabled = false,
  label,
}: {
  kind: "schedule" | "configure" | "policy" | "review" | "integrity" | "official" | "season_awards";
  season?: string;
  userId?: string;
  children: ReactNode;
  disabled?: boolean;
  label: string;
}) {
  const [state, action, pending] = useActionState<SeasonActionState, FormData>(
    reviewSeason,
    { error: null, success: false },
  );
  return (
    <form
      action={disabled ? undefined : action}
      onSubmit={disabled ? (event) => event.preventDefault() : undefined}
      className="space-y-4"
    >
      <input type="hidden" name="kind" value={kind} />
      {season && <input type="hidden" name="season" value={season} />}{" "}
      {userId && <input type="hidden" name="user_id" value={userId} />}
      <fieldset disabled={disabled || pending} className="space-y-4">
        {children}
        <label className="block text-xs text-muted">
          Review reason
          <textarea
            name="reason"
            required
            minLength={5}
            maxLength={500}
            className="text-field mt-2"
            rows={2}
          />
        </label>
        <Button type="submit" className="h-11">
          {pending ? "SAVING…" : label}
        </Button>
      </fieldset>
      {state.error && (
        <p role="alert" className="text-xs text-defeat">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="text-xs text-victory">
          Saved with audit record. No grades modified.
        </p>
      )}
    </form>
  );
}
