import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import katex from "katex";
import { renderMath, validateMath } from "../src/features/question-bank/math";
import { MathText } from "../src/components/questions/math-text";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";
import {
  reviewNow,
  reviewSnapshot,
} from "../src/dev/time-attack-preview/fixtures";

const exactExample = String.raw`$\lim_{x\to2}(3x+1)$`;

test("exact inline limit stacks its bound under lim without creating a block", () => {
  const html = renderToStaticMarkup(
    createElement(MathText, {
      text: `Evaluate ${exactExample} using direct substitution.`,
    }),
  );
  assert.match(html, /<munder>/);
  assert.match(html, /class="mop op-limits"/);
  assert.match(html, /class="math-inline"/);
  assert.match(html, /Evaluate /);
  assert.match(html, / using direct substitution\./);
  assert.doesNotMatch(html, /katex-display|math-display|data-math-error/);
});

test("one-sided, infinite and L'Hopital limits retain stacked bounds", () => {
  for (const expression of [
    String.raw`\lim_{x\to2^-}f(x)`,
    String.raw`\lim_{x\to2^+}f(x)`,
    String.raw`\lim_{x\to\infty}\frac{1}{x}`,
    String.raw`\lim_{x\to-\infty}\frac{1}{x}`,
    String.raw`\lim_{x\to0}\frac{e^x-1}{x}=\lim_{x\to0}\frac{e^x}{1}`,
    String.raw`\lim\limits_{x\to0}\frac{\sin x}{x}`,
  ]) {
    validateMath(`$${expression}$`);
    const html = renderMath(expression, false);
    const limits = expression.match(/\\lim(?![A-Za-z])/g)!.length;
    assert.equal((html.match(/<munder>/g) ?? []).length, limits);
    assert.equal((html.match(/class="mop op-limits"/g) ?? []).length, limits);
    assert.doesNotMatch(html, /katex-display/);
  }
  assert.match(renderMath(String.raw`\lim_{x\to0}f(x)`, true), /katex-display/);
});

test("non-limit math keeps its original KaTeX layout and fresh macro scope", () => {
  for (const expression of [
    String.raw`\frac{1}{2}`,
    String.raw`\frac{d}{dx}x^2=2x`,
    String.raw`f'(x)+f''(x)`,
    String.raw`\int_0^1 x^2\,dx`,
    String.raw`\sum_{n=1}^5 n`,
    String.raw`\limsup_{n\to\infty}a_n`,
  ]) {
    for (const display of [false, true])
      assert.equal(
        renderMath(expression, display),
        katex.renderToString(expression, { displayMode: display }),
      );
  }
  renderMath(String.raw`\gdef\lim{changed}\lim`, false);
  assert.match(renderMath(String.raw`\lim_{x\to2}x`, false), /<munder>/);
  assert.throws(() => renderMath(String.raw`\lim_{x\to2`, false));
});

for (const stage of ["Normal", "Item Battle"] as const)
  test(`${stage}: live question and choice components stack inline limit bounds`, () => {
    const snapshot = reviewSnapshot(stage);
    snapshot.question!.text = `Evaluate ${exactExample}.`;
    snapshot.question!.choices[0]!.text = exactExample;
    const html = renderToStaticMarkup(
      createElement(TimeQuestionPanel, {
        snapshot,
        now: reviewNow,
        busy: false,
        onAnswer: () => {},
      }),
    );
    assert.equal((html.match(/<munder>/g) ?? []).length, 2);
    assert.equal((html.match(/class="mop op-limits"/g) ?? []).length, 2);
    assert.match(html, /combat-math-question/);
    assert.match(html, /combat-answer-text/);
    assert.doesNotMatch(html, /katex-display|data-math-error/);
  });
