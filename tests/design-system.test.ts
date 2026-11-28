import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { XPProgress } from "../src/components/arena/xp-progress";
import { ArenaReveal } from "../src/components/motion/arena-reveal";
import { RatingDisplay } from "../src/components/motion/rating-display";

test("XP presentation uses the current level interval, including boundaries beyond Level 5", () => {
  for (const [totalXp, label, percent] of [
    [199, "199 / 200 XP to level 2", 99.5],
    [200, "0 / 300 XP to level 3", 0],
    [225, "25 / 300 XP to level 3", 25 / 3],
    [1400, "0 / 600 XP to level 6", 0],
    [2300, "300 / 700 XP to level 7", 300 / 7],
  ] as const) {
    const html = renderToStaticMarkup(createElement(XPProgress, { totalXp }));
    assert.ok(html.includes(label), label);
    const actual = html.match(/aria-valuenow="([0-9.]+)"/);
    assert.ok(
      actual,
      "Progress must expose its value to assistive technology.",
    );
    assert.ok(Math.abs(Number(actual[1]) - percent) < 1e-9);
  }
});

test("essential results are visible in server HTML before any motion or browser storage", () => {
  const html = renderToStaticMarkup(
    jsx(ArenaReveal, {
      onceKey: "test-result",
      children: createElement(RatingDisplay, {
        before: 1000,
        after: 985,
        matchId: "test-result",
      }),
    }),
  );
  assert.ok(html.includes("1000 to 985, change -15"));
  assert.ok(html.includes("-15 RP"));
  assert.ok(!html.includes("opacity:0"));
  assert.ok(!html.includes("visibility:hidden"));
});

test("achievement cards expose rarity, verified progress, earned titles and pending season states", async () => {
  const { AchievementCard } = await import("../src/components/arena/achievement-card");
  const mastery = renderToStaticMarkup(createElement(AchievementCard, {
    id: "limit_breaker", unlocked: false, progress: { value: 19, accuracy: 84.99 },
  }));
  assert.match(mastery, /data-rarity="Rare"/);
  assert.match(mastery, /19\/20/);
  assert.match(mastery, /84\.9% first-attempt accuracy/);
  assert.match(mastery, /Reward title: Limit Breaker/);
  const contender = renderToStaticMarkup(createElement(AchievementCard, { id: "contender", unlocked: true }));
  assert.match(contender, /Unlocked/);
  assert.doesNotMatch(contender, /Reward title/);
  const seasonal = renderToStaticMarkup(createElement(AchievementCard, { id: "season_champion", unlocked: false, progress: { value: 0 } }));
  assert.match(seasonal, /data-rarity="Legendary"/);
  assert.match(seasonal, /Awarded after official season results are confirmed/);
  assert.match(seasonal, /<progress/);
});
