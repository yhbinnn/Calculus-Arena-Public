import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TimeItemTray } from "../src/components/time-attack/item-tray";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";
import { reviewNow, reviewSnapshot } from "../src/dev/time-attack-preview/fixtures";

test("long question math, table and graph stay in the question region with answers outside it", () => {
  const snapshot = reviewSnapshot("Item Battle");
  snapshot.question!.text = `${"Read the following information. ".repeat(80)} Evaluate $\\frac{x^2-4}{x-2}$.`;
  snapshot.question!.assets = [
    { type: "table", caption: "Function values", headers: ["$x$", "$f(x)$"], rows: [["2", "4"]] },
    { type: "graph", src: "/battle/questions/q1.png", alt: "Graph of the function" },
  ];
  const html = renderToStaticMarkup(createElement(TimeQuestionPanel, {
    snapshot, now: reviewNow, busy: false, onAnswer: () => {},
  }));
  const questionRegion = html.slice(html.indexOf('aria-label="Question content"'), html.indexOf("<form"));
  assert.match(questionRegion, /tabindex="0"/);
  assert.match(questionRegion, /class="katex"/);
  assert.match(questionRegion, /<table/);
  assert.match(questionRegion, /alt="Graph of the function"/);
  assert.doesNotMatch(questionRegion, /type="radio"/);
  assert.equal((html.match(/type="radio"/g) ?? []).length, 4);
  assert.match(html, /LOCK ANSWER/);
});

test("question layout preserves blackout and penalty gates and remaining 50\/50 choices", () => {
  for (const stage of ["Blackout", "Incorrect", "50/50"] as const) {
    const snapshot = reviewSnapshot(stage);
    const html = renderToStaticMarkup(createElement(TimeQuestionPanel, {
      snapshot, now: reviewNow, busy: false, onAnswer: () => {},
    }));
    assert.equal((html.match(/type="radio"/g) ?? []).length, snapshot.question!.choices.length);
    if (stage !== "50/50") {
      assert.match(html, /inert=""/);
      assert.match(html, /<fieldset disabled=""/);
    }
    assert.match(html, /type="submit" disabled=""/);
  }
});

test("footer mode keeps the answer form and choices but never duplicates the Lock Answer control", () => {
  const props = { snapshot: reviewSnapshot("Item Battle"), now: reviewNow, busy: false, onAnswer: () => {} };
  const footer = renderToStaticMarkup(createElement(TimeQuestionPanel, { ...props, renderLayout: (question) => question }));
  assert.equal((footer.match(/type="radio"/g) ?? []).length, 4);
  assert.match(footer, /<form id="[^"]+"/);
  assert.doesNotMatch(footer, /class="combat-lock-button"/);
  const standalone = renderToStaticMarkup(createElement(TimeQuestionPanel, props));
  const id = standalone.match(/<form id="([^"]+)"/)![1];
  assert.ok(standalone.includes(`form="${id}"`));
  assert.equal((standalone.match(/class="combat-lock-button"/g) ?? []).length, 1);
});


test("retired Freeze timestamps never hide or disable current choices", () => {
  const snapshot = reviewSnapshot("Item Battle");
  snapshot.own!.freeze_until = new Date(reviewNow + 4000).toISOString();
  const html = renderToStaticMarkup(createElement(TimeQuestionPanel, { snapshot, now: reviewNow, busy: false, onAnswer: () => {} }));
  assert.doesNotMatch(html, /combat-freeze-overlay|FROZEN|<fieldset disabled/);
  assert.equal((html.match(/type="radio"/g) ?? []).length, 4);
});
test("empty inventory renders exactly Q and E with only centered EMPTY labels", () => {
  const snapshot = reviewSnapshot("Item Battle");
  snapshot.own!.inventory = [];
  const html = renderToStaticMarkup(createElement(TimeItemTray, { snapshot, now: reviewNow, busy: false, onUse: () => {} }));
  assert.equal((html.match(/>EMPTY</g) ?? []).length, 2);
  assert.equal((html.match(/aria-keyshortcuts=/g) ?? []).length, 2);
  assert.match(html, /aria-keyshortcuts="Q"/);
  assert.match(html, /aria-keyshortcuts="E"/);
  assert.doesNotMatch(html, /EMPTY SLOT|ANSWER CORRECTLY|combat-item-state/);
});

test("cached retired Freeze inventory never appears in either action slot", () => {
  const snapshot=reviewSnapshot("Item Battle");
  snapshot.own!.inventory=[{id:"retired",kind:"freeze"},{id:"live",kind:"blackout"}];
  const html=renderToStaticMarkup(createElement(TimeItemTray,{snapshot,now:reviewNow,busy:false,onUse:()=>{}}));
  assert.doesNotMatch(html,/FREEZE|data-item="freeze"/);
  assert.match(html,/BLACKOUT · Q/);
  assert.match(html,/Empty slot E/);
});
