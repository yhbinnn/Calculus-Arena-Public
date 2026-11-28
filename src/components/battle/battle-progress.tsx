import { Check } from "lucide-react";

export function BattleProgress({
  label,
  completed,
  total,
  current = false,
}: {
  label: string;
  completed: number;
  total: number;
  current?: boolean;
}) {
  const count = Math.max(0, Math.min(total, completed));
  return (
    <div className="min-w-0">
      <div className="battle-progress-summary mb-3 flex items-center justify-between gap-4">
        <span className="arena-label text-muted">{label}</span>
        <span className="font-mono text-xs text-muted">
          {count}
          <span className="mx-1 text-line">/</span>
          {total} submitted
        </span>
      </div>
      <ol
        aria-label={`${label}: ${count} of ${total} questions submitted`}
        className="flex gap-2.5"
      >
        {Array.from({ length: total }, (_, index) => (
          <li
            key={index}
            className={`progress-dot ${index < count ? "is-complete" : current && index === count ? "is-current" : ""}`}
          >
            <span className="sr-only">
              Question {index + 1}:{" "}
              {index < count ? "submitted" : "not submitted"}
            </span>
            {index < count && (
              <Check size={12} strokeWidth={3} aria-hidden="true" />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
