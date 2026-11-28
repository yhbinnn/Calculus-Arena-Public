"use client";
import { useId, useState, type ReactNode } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import type { TimeSnapshot } from "@/features/time-attack/types";
import { QuestionAssets } from "@/components/questions/question-assets";
import { QuestionImage } from "@/components/questions/question-image";
import { MathText } from "./math-text";
import { isBlackoutActive } from "@/features/time-attack/feedback";
import { timeAttackRules } from "@/features/time-attack/rules";
export function TimeQuestionPanel({
  snapshot,
  now,
  busy,
  onAnswer,
  renderLayout,
}: {
  snapshot: TimeSnapshot;
  now: number;
  busy: boolean;
  onAnswer: (choice: string) => void;
  renderLayout?: (question: ReactNode, lockButton: ReactNode) => ReactNode;
}) {
  const formId = useId();
  const question = snapshot.question!,
    [selected, setSelected] = useState<string | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const zoomed = zoomedImage === question.instance_id;
  const blackout = isBlackoutActive(snapshot, now),
    effect = snapshot.own?.effect;
  const shuffle =
    effect?.kind === "shuffle" &&
    effect.question_instance_id === question.instance_id &&
    Date.parse(effect.until) > now;
  const validSelection = question.choices.some((c) => c.id === selected && !c.disabled)
    ? selected
    : null;
  const penalty =
    Math.max(0, Date.parse(snapshot.own?.answer_available_at ?? "") - now) || 0;
  const canSubmit =
    !!validSelection &&
    !busy &&
    !blackout &&
    !penalty &&
    now >= Date.parse(question.issued_at) + timeAttackRules.minimum_answer_ms &&
    now < Date.parse(snapshot.match!.ends_at!);
  const lockButton = (
    <button
      form={formId}
      className="combat-lock-button"
      type="submit"
      disabled={!canSubmit}
    >
      <span>{busy ? "TRANSMITTING" : "LOCK ANSWER"}</span>
      <ArrowRight size={19} aria-hidden="true" />
    </button>
  );
  const panel = (
    <section
      className={`combat-question ${question.image ? "combat-image-question" : ""} ${penalty ? "combat-question-penalized" : ""} ${shuffle ? "combat-question-shuffle" : ""}`}
      aria-label="Current calculus question"
    >
      <div
        inert={blackout || penalty > 0}
        aria-hidden={blackout || penalty > 0}
        className={`combat-question-content ${blackout ? "invisible" : ""}`}
      >
        <div className="combat-question-meta">
          <span>
            <i />
            QUESTION <b>{String(question.number).padStart(2, "0")}</b>
          </span>
          <span>
            UNIT {question.unit} <em>/</em> {question.topic.toUpperCase()}
          </span>
          <span
            className="combat-difficulty"
            aria-label={`Difficulty ${question.difficulty} of 5`}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <i key={n} data-filled={n <= question.difficulty} />
            ))}
          </span>
          {snapshot.own?.double_points && <span>2× POINTS READY</span>}
          {question.base_points !== undefined && (
            <span>{question.base_points} POINTS</span>
          )}
        </div>
        <div
          key={question.instance_id}
          className="combat-question-scroll"
          role="region"
          aria-label="Question content"
          tabIndex={0}
        >
          {question.image ? (
            <>
              <button
                className="combat-image-zoom"
                type="button"
                aria-pressed={zoomed}
                onClick={() => setZoomedImage(zoomed ? null : question.instance_id)}
              >
                {zoomed ? "Fit image" : "Enlarge image"}
              </button>
              <QuestionImage
                image={question.image}
                className={`combat-question-image ${zoomed ? "combat-question-image-zoomed" : ""}`}
                eager
              />
            </>
          ) : (
            <>
              <div className="combat-question-core">
                <span className="combat-question-reticle" aria-hidden="true" />
                <h2 key={question.instance_id} className="combat-math-question">
                  <MathText text={question.text} />
                </h2>
                <span className="combat-question-rule" aria-hidden="true" />
              </div>
              <QuestionAssets assets={question.assets} />
            </>
          )}
        </div>
        <form
          id={formId}
          className="combat-answer-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) onAnswer(validSelection!);
          }}
        >
          <div className="combat-answer-area">
          <fieldset
            disabled={busy || blackout || penalty > 0}
            className="combat-answer-grid"
          >
            <legend className="sr-only">Choose an answer</legend>
              {question.choices.map((choice, index) => (
                <label
                  key={choice.id}
                  className={`combat-answer ${choice.disabled ? "combat-answer-eliminated" : ""} ${validSelection === choice.id ? "combat-answer-selected" : ""}`}
                >
                  <input
                    type="radio"
                    className="sr-only"
                    name="answer"
                    value={choice.id}
                    checked={validSelection === choice.id}
                    disabled={choice.disabled}
                    aria-label={choice.label ? `Answer ${choice.label}` : undefined}
                    onChange={() => setSelected(choice.id)}
                  />
                  <span className="combat-answer-key" aria-hidden="true">
                    {choice.label ?? String.fromCharCode(65 + index)}
                  </span>
                  {choice.text !== undefined && (
                    <span className="combat-answer-text">
                      <MathText text={choice.text} />
                    </span>
                  )}
                  {!choice.label && (validSelection === choice.id ? (
                    <CheckCircle2
                      className="combat-answer-check"
                      size={19}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="combat-answer-marker" aria-hidden="true" />
                  ))}
                </label>
              ))}
          </fieldset>
          </div>
          <div className={!renderLayout ? "combat-submit-row" : "combat-submit-row sr-only"}>
            <div
              className="combat-answer-feedback"
              aria-live="polite"
              aria-atomic="true"
            >
              <span className="combat-answer-guidance" role="status">
                {busy ? "Checking your answer…" : "Select your answer"}
                <span>
                  {busy ? "Score confirmed by the server" : "Then lock it in"}
                </span>
              </span>
            </div>
            {!renderLayout && lockButton}
          </div>
        </form>
      </div>
    </section>
  );
  return renderLayout ? renderLayout(panel, lockButton) : panel;
}
