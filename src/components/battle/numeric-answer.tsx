"use client";

import { useId } from "react";

export function NumericAnswer({
  value,
  onChange,
  disabled,
  error,
  unit,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error: string | null;
  unit?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">
        Your answer{unit ? ` (${unit})` : ""}
      </label>
      <input
        id={id}
        name="answer"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        required
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="text-field !min-h-14 !text-lg !font-mono"
        placeholder="Enter a number"
        aria-invalid={!!error}
        aria-describedby={`${id}-help`}
      />
      <p
        id={`${id}-help`}
        className={`mt-3 text-xs leading-5 ${error ? "text-red-300" : "text-muted"}`}
        role={error ? "alert" : undefined}
      >
        {error ??
          "Use a number or decimal, such as -2.5. Scientific notation also works."}
      </p>
    </div>
  );
}
