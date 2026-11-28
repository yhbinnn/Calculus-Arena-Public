import katex from "katex";
export type MathPart = { text: string; math: boolean; display: boolean };
/** Delimited math only; existing Unicode and English remain literal text. Escape currency as \\$ . */
export function splitMath(text: string): MathPart[] {
  const parts: MathPart[] = [];
  let plain = "",
    i = 0;
  const flush = () => {
    if (plain) parts.push({ text: plain, math: false, display: false });
    plain = "";
  };
  while (i < text.length) {
    if (text.startsWith("\\$", i)) {
      plain += "$";
      i += 2;
      continue;
    }
    const open = ["$$", "\\[", "\\(", "$"].find((s) => text.startsWith(s, i));
    if (!open) {
      if (text.startsWith("\\]", i) || text.startsWith("\\)", i))
        throw new Error("Unmatched math delimiter.");
      plain += text[i++];
      continue;
    }
    flush();
    const close = open === "\\[" ? "\\]" : open === "\\(" ? "\\)" : open;
    const start = i + open.length;
    let end = start;
    while (
      end < text.length &&
      !(text.startsWith(close, end) && text[end - 1] !== "\\")
    )
      end++;
    if (end === text.length) throw new Error("Unclosed math delimiter.");
    const expression = text.slice(start, end);
    if (!expression.trim()) throw new Error("Empty math expression.");
    parts.push({
      text: expression,
      math: true,
      display: open === "$$" || open === "\\[",
    });
    i = end + close.length;
  }
  flush();
  return parts;
}
export function renderMath(expression: string, display: boolean) {
  // Fresh macro scope, finite expansion and no trusted HTML/URLs.
  return katex.renderToString(expression, {
    displayMode: display,
    throwOnError: true,
    strict: "error",
    trust: false,
    maxExpand: 200,
    maxSize: 20,
    // Stack only lim's bounds, even in a sentence. Keep the surrounding
    // expression in text style so fractions and other operators stay unchanged.
    macros: { "\\lim": "\\operatorname*{lim}\\limits" },
    output: "htmlAndMathml",
  });
}
export function validateMath(text: string) {
  for (const part of splitMath(text))
    if (part.math) renderMath(part.text, part.display);
}
