import {
  renderMath,
  splitMath,
  type MathPart,
} from "@/features/question-bank/math";
export function MathText({ text }: { text: string }) {
  let parts: (MathPart & { html?: string })[] | null = null;
  try {
    parts = splitMath(text).map((part) => ({
      ...part,
      html: part.math ? renderMath(part.text, part.display) : undefined,
    }));
  } catch {
    /* Invalid historical content stays readable; imports reject it. */
  }
  if (!parts)
    return (
      <span
        className="math-error whitespace-pre-wrap"
        data-math-error="true"
        title="Invalid math; review the source"
      >
        {text}
      </span>
    );
  return (
    <span className="time-math-text whitespace-pre-wrap [overflow-wrap:anywhere]">
      {parts.map((part, i) =>
        part.math ? (
          <span
            key={i}
            className={part.display ? "math-display" : "math-inline"}
            dangerouslySetInnerHTML={{ __html: part.html! }}
          />
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </span>
  );
}
