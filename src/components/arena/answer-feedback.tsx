"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Check, LoaderCircle, X } from "lucide-react";

type Feedback = { id: string; correct: boolean; at: string };
/** Presentation only. The supplied server deadline is also enforced in SQL. */
export function AnswerFeedback({
  feedback,
  availableAt,
  now,
  pending,
  points,
}: {
  feedback?: Feedback | null;
  availableAt?: string | null;
  now: number;
  pending: boolean;
  points?: number;
}) {
  const [expired, setExpired] = useState<string | null>(null);
  const id = feedback?.id ?? null;
  const confirmedAt = Date.parse(feedback?.at ?? "");
  const available = Date.parse(availableAt ?? "");
  // Keep the existing 500ms confirmation and authoritative incorrect-answer
  // penalty. A restore or next question must never restart an old confirmation.
  const deadline = feedback && !feedback.correct && Number.isFinite(available)
    ? available : confirmedAt + 500;
  const showFeedback = !!feedback && expired !== id && now >= confirmedAt && now < deadline;
  useEffect(() => {
    if (!id || !showFeedback || pending) return;
    // Wake exactly at the supplied deadline, even between parent clock ticks.
    const hide = setTimeout(() => setExpired(id), Math.ceil(deadline - now));
    return () => clearTimeout(hide);
  }, [id, showFeedback, pending, deadline, now]);
  const remaining = !pending && showFeedback && !feedback?.correct
    ? Math.max(0, available - now) || 0 : 0;
  if (!pending && !showFeedback) return null;
  const correct = !pending && !!feedback?.correct;
  return (
    <div
      key={pending ? "pending" : id}
      className={`answer-response ${remaining ? "answer-response-penalty" : ""}`}
      data-tone={pending ? "pending" : correct ? "correct" : "incorrect"}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="answer-response-icon" aria-hidden="true">
        {pending ? <LoaderCircle /> : correct ? <Check /> : <X />}
      </span>
      <div className="answer-response-copy">
        <strong>
          {pending ? "Checking answer" : correct ? "CORRECT" : "INCORRECT"}
        </strong>
        <span>
          {pending
            ? "Server verification"
            : correct
              ? points === undefined
                ? "Answer confirmed"
                : `+${points} ${points === 1 ? "POINT" : "POINTS"}`
              : "0 POINTS"}
        </span>
      </div>
      {remaining > 0 && (
        <>
          <span className="answer-response-countdown" aria-hidden="true">
            <b>
              {(remaining / 1000).toFixed(1)}
              <small>s</small>
            </b>
            <span>Next question</span>
          </span>
          <span className="sr-only">
            Next question unlocks after a 2.5 second penalty. Your opponent
            keeps playing.
          </span>
          <span className="answer-response-track" aria-hidden="true">
            <i
              style={
                {
                  transform: `scaleX(${Math.min(1, remaining / 2500)})`,
                } as CSSProperties
              }
            />
          </span>
        </>
      )}
    </div>
  );
}
