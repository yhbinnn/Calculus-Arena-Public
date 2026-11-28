import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  demoFrames,
  previewScreens,
  adjacentScreen,
} from "../src/dev/battle-preview/model";
import {
  previewResult,
  previewQuestions,
} from "../src/dev/battle-preview/fixtures";
import { NumberTicker } from "../src/components/ui/number-ticker";
import { BorderBeam } from "../src/components/ui/border-beam";

test("local preview offers fifteen states and the demo shows every original screenshot", () => {
  assert.equal(new Set(previewScreens.map((s) => s.id)).size, 15);
  assert.deepEqual(
    [
      ...new Set(
        demoFrames.flatMap((f) =>
          f.question === undefined ? [] : [f.question],
        ),
      ),
    ].sort(),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(
    demoFrames.filter((f) => f.screen === "countdown").map((f) => f.countdown),
    [3, 2, 1, 0],
  );
  assert.ok(demoFrames.every((f) => f.duration > 0));
  assert.equal(adjacentScreen("lobby", -1), "rematch");
  assert.equal(adjacentScreen("rematch", 1), "lobby");
  assert.deepEqual(
    previewQuestions.map((q) => q.imageSrc),
    [1, 2, 3, 4, 5].map((i) => `/battle/questions/q${i}.png`),
  );
});

test("synthetic results keep displayed totals consistent without answer choices or grading", () => {
  for (const outcome of ["victory", "defeat", "draw"] as const) {
    const result = previewResult(outcome, true);
    assert.equal(
      result.questions.filter((q) => q.youCorrect).length,
      result.youCorrect,
    );
    assert.equal(
      result.questions.filter((q) => q.opponentCorrect).length,
      result.opponentCorrect,
    );
    assert.equal(
      result.progression!.xp_before + result.progression!.xp_earned,
      result.progression!.total_xp,
    );
    assert.ok(
      result.questions.every(
        (q) => Object.keys(q).sort().join() === "id,opponentCorrect,youCorrect",
      ),
    );
  }
});

test("registry effects preserve meaningful SSR content and avoid hydration-only decoration", () => {
  const ticker = renderToStaticMarkup(
    createElement(NumberTicker, { value: 1015, startValue: 1000 }),
  );
  assert.ok(ticker.includes("1,015"));
  assert.equal(renderToStaticMarkup(createElement(BorderBeam)), "");
});
