export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const ACCEPTED_PHOTO_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export function validateNickname(
  value: unknown,
): { value: string; error?: never } | { error: string; value?: never } {
  if (typeof value !== "string") return { error: "Enter a nickname." };
  const nickname = value.normalize("NFC").trim();
  if (!/^[A-Za-z0-9_가-힣]{3,24}$/.test(nickname))
    return {
      error: "Use 3–24 letters (English or Korean), numbers, or underscores.",
    };
  return { value: nickname };
}

export function validateRealName(
  value: unknown,
): { value: string; error?: never } | { error: string; value?: never } {
  if (typeof value !== "string") return { error: "Enter your real name." };
  const name = value.normalize("NFC").trim();
  // C0/C1 control characters are never part of a display name.
  const containsControl = Array.from(name).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 32 || (code >= 127 && code <= 159);
  });
  if (
    Array.from(name).length < 2 ||
    Array.from(name).length > 80 ||
    containsControl
  )
    return {
      error:
        "Enter a real name between 2 and 80 characters, without control characters.",
    };
  return { value: name };
}

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}
