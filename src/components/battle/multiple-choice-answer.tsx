import { MathText } from "@/components/questions/math-text";
import type { BattleQuestionData } from "@/features/battle/types";

type ChoiceQuestion = Extract<BattleQuestionData, { type: "multiple-choice" }>;

export function MultipleChoiceAnswer({
  question,
  selected,
  onSelect,
  disabled,
  outcome,
}: {
  question: ChoiceQuestion;
  selected: string;
  onSelect: (value: string) => void;
  disabled: boolean;
  outcome?: "correct" | "incorrect";
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-3 text-xs text-muted">Select one answer</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {question.choices.map((choice, index) => (
          <label
            key={choice.id}
            data-outcome={selected === choice.id ? outcome : undefined}
            className={`answer-option ${selected === choice.id ? "is-selected" : ""}`}
          >
            <input
              type="radio"
              name={`answer-${question.id}`}
              value={choice.id}
              checked={selected === choice.id}
              onChange={() => onSelect(choice.id)}
              required
              className="sr-only"
            />
            <span className="answer-letter" aria-hidden="true">
              {String.fromCharCode(65 + index)}
            </span>
            <span className="min-w-0 break-words text-base">
              <MathText text={choice.label} />
            </span>
            <span
              className={`ml-auto size-3 shrink-0 rounded-full border ${selected === choice.id ? "border-accent bg-accent" : "border-muted"}`}
              aria-hidden="true"
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
