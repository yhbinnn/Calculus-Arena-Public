export function parseNumericAnswer(value: string): number | null {
  const trimmed = value.trim();
  if (
    trimmed.length > 64 ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)
  )
    return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}
export function normalizeAnswer(
  type: "numeric" | "multiple-choice",
  value: unknown,
): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (type === "numeric") {
    const number = parseNumericAnswer(String(value));
    return number === null ? null : String(number);
  }
  const choice = String(value).trim().toUpperCase();
  return /^[A-D]$/.test(choice) ? choice : null;
}
