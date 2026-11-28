"use client";

import { useState, type FormEvent, type Ref } from "react";
import { ArrowRight, Check, LockKeyhole, ZoomIn, ZoomOut } from "lucide-react";
import type { BattleQuestionData } from "@/features/battle/types";
import { parseNumericAnswer } from "@/features/battle/questions/normalize";
import Image from "next/image";
import { MultipleChoiceAnswer } from "./multiple-choice-answer";
import { NumericAnswer } from "./numeric-answer";
import { ArenaReveal } from "@/components/motion/arena-reveal";
import { Button } from "@/components/ui/button";

export function BattleQuestion({
  question,
  number,
  total,
  locked,
  pending,
  onSubmit,
  headingRef,
  pressure,
  answerFeedback,
  penalty = false,
}: {
  question: BattleQuestionData;
  number: number;
  total: number;
  locked: boolean;
  pending: boolean;
  onSubmit: (value: string | number) => void;
  headingRef: Ref<HTMLHeadingElement>;
  answerFeedback?: { id: string; correct: boolean } | null;
  penalty?: boolean;
  pressure?: { final: boolean; clutch: boolean; close: boolean };
}) {
  const [zoomed, setZoomed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || pending || imageFailed) return;
    const answer =
      question.type === "numeric" ? parseNumericAnswer(value) : value;
    if (answer === null || answer === "") {
      setError("Enter a valid, finite number, such as -2.5.");
      return;
    }
    onSubmit(answer);
  }
  return (
    <ArenaReveal>
      <section
        className={`arena-panel mx-auto w-full max-w-3xl p-4 sm:p-8 ${pressure?.clutch ? "border-warning/40" : ""}`}
        aria-labelledby="battle-question-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="arena-label text-accent">
            QUESTION {number} / {total}
          </p>
          <span className="arena-tag">Calculus</span>
        </div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          id="battle-question-heading"
          className="mt-7 text-xl font-medium leading-8 tracking-tight sm:text-2xl"
        >
          {pressure?.clutch
            ? "Clutch question. Stay sharp."
            : pressure?.final
              ? "Final question. Make it count."
              : "Focus. Solve. Lock it in."}
        </h2>
        <div
          id="question-image-view"
          tabIndex={zoomed ? 0 : undefined}
          aria-label={
            zoomed
              ? "Enlarged question; scroll to read the full image"
              : undefined
          }
          className={`question-image-frame ${zoomed ? "is-zoomed" : ""}`}
        >
          <Image
            key={imageAttempt}
            src={`${question.imageSrc}${imageAttempt ? `?retry=${imageAttempt}` : ""}`}
            width={question.width}
            height={question.height}
            alt={`Battle question ${number}`}
            unoptimized
            priority
            className={`h-auto object-contain ${zoomed ? "w-[max(100%,900px)] max-w-none" : "w-full"}`}
            onError={() => setImageFailed(true)}
            onLoad={() => setImageFailed(false)}
          />
        </div>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            aria-pressed={zoomed}
            aria-controls="question-image-view"
            onClick={() => setZoomed((value) => !value)}
          >
            {zoomed ? (
              <ZoomOut size={15} aria-hidden="true" />
            ) : (
              <ZoomIn size={15} aria-hidden="true" />
            )}
            {zoomed ? "Fit full question" : "Enlarge question"}
          </Button>
          <a
            href={question.imageSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center text-xs text-muted underline"
          >
            Open full-size question image
          </a>
        </div>
        {zoomed && (
          <p className="mb-5 text-xs leading-5 text-muted">
            Swipe or scroll inside the image to read it. Use Fit full question
            to see the whole screenshot.
          </p>
        )}
        {imageFailed && (
          <p role="alert" className="mb-5 text-sm text-red-300">
            The question image could not load. Your progress is saved.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => setImageAttempt((v) => v + 1)}
            >
              Retry image
            </button>
          </p>
        )}
        <form onSubmit={submit}>
          {question.type === "multiple-choice" ? (
            <MultipleChoiceAnswer
              question={question}
              selected={value}
              onSelect={setValue}
              disabled={locked || pending || imageFailed}
              outcome={
                answerFeedback?.id === question.id
                  ? answerFeedback.correct
                    ? "correct"
                    : "incorrect"
                  : undefined
              }
            />
          ) : (
            <NumericAnswer
              value={value}
              onChange={(next) => {
                setValue(next);
                setError(null);
              }}
              disabled={locked || pending || imageFailed}
              error={error}
              unit={question.unit}
            />
          )}
          <div className="mt-7 flex flex-col-reverse items-stretch gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 text-xs text-muted">
              <LockKeyhole size={13} aria-hidden="true" />
              Your answer locks when submitted.
            </p>
            <Button
              type="submit"
              disabled={locked || pending || imageFailed || !value.trim()}
              className="h-12 px-6 sm:min-w-48"
            >
              {locked ? (
                <>
                  <Check size={16} aria-hidden="true" />
                  Answer locked
                </>
              ) : (
                <>
                  {pending ? "Submitting…" : "LOCK ANSWER"}
                  <ArrowRight size={16} aria-hidden="true" />
                </>
              )}
            </Button>
          </div>
          <ArenaReveal key={locked ? "locked" : "input"}>
            <p
              role="status"
              aria-live="polite"
              className={`mt-3 min-h-5 text-xs ${locked ? "text-accent" : "text-muted"}`}
            >
              {locked
                ? penalty
                  ? "Incorrect · 0 points. Next question unlocks after the penalty."
                  : number === total
                    ? "Answer locked. Round complete."
                    : "Answer locked. Next question…"
                : "Your answer is final once submitted."}
            </p>
          </ArenaReveal>
        </form>
      </section>
    </ArenaReveal>
  );
}
