import { test } from "node:test";
import { battleNoticeDuration, shieldRemainingMs } from "../src/features/time-attack/feedback";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  advanceFeedback,
  emptyFeedback,
  eventNotice,
  isBlackoutActive,
  prominentNotice,
} from "../src/features/time-attack/feedback";
import {
  reviewSnapshot,
  reviewNow,
  reviewPlayer,
} from "../src/dev/time-attack-preview/fixtures";
import { ArenaEffects } from "../src/components/time-attack/arena-effects";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";

test("event notifications distinguish both perspectives, acquisition, defense and reflected target", () => {
  const e = {
    id: "1",
    actor: reviewPlayer,
    target: "peer",
    kind: "item_acquired",
    at: new Date(reviewNow).toISOString(),
    item_kind: "reflect" as const,
  };
  assert.equal(eventNotice(e, reviewPlayer)!.title, "ITEM RECEIVED!");
  assert.match(eventNotice(e, "peer")!.title, /OPPONENT ACQUIRED/);
  assert.match(
    eventNotice({ ...e, kind: "item_used" }, reviewPlayer)!.title,
    /YOU USED REFLECT/,
  );
  assert.match(
    eventNotice({ ...e, kind: "shield_blocked" }, "peer")!.title,
    /BLOCKED/,
  );
  assert.match(
    eventNotice({ ...e, kind: "attack_reflected" }, "peer")!.detail,
    /YOU · original attacker/,
  );
  assert.equal(eventNotice({ ...e, kind: "unknown" }, reviewPlayer), null);
});
test("polling, initial restore and reconnect cannot replay item announcements or sounds", () => {
  const s = reviewSnapshot("Item Battle");
  let state = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
  const event = {
    id: "new",
    kind: "item_acquired",
    actor: reviewPlayer,
    target: reviewPlayer,
    at: s.server_now,
    item_kind: "blackout" as const,
    item_id: "item",
  };
  s.events = [event];
  state = advanceFeedback(state, s, reviewPlayer, reviewNow);
  assert.equal(state.notices.length, 1);
  assert.equal(state.notices[0]!.sound, "acquired");
  assert.equal(advanceFeedback(state, s, reviewPlayer, reviewNow + 200), state);
  assert.equal(
    advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow + 2000).notices.length,
    0,
  );
  assert.equal(prominentNotice(state.notices, reviewNow + 3000), undefined);
});
test("one prominent event wins a burst, but acquisition remains in bounded feed", () => {
  const s = reviewSnapshot("Item Battle");
  let state = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
  s.events = [
    {
      id: "acquire",
      kind: "item_acquired",
      actor: reviewPlayer,
      target: reviewPlayer,
      at: s.server_now,
      item_kind: "shield",
    },
    {
      id: "reflect",
      kind: "attack_reflected",
      actor: "peer",
      target: reviewPlayer,
      at: s.server_now,
      item_kind: "blackout",
    },
  ];
  state = advanceFeedback(state, s, reviewPlayer, reviewNow);
  assert.equal(state.notices.length, 2);
  assert.equal(prominentNotice(state.notices, reviewNow)?.id, "reflect");
});
test("lead, tie, final 30 seconds and 3/5 streaks announce once without score mutation", () => {
  const s = reviewSnapshot("Item Battle");
  let state = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
  s.players[0]!.score = 200;
  s.match!.revision++;
  state = advanceFeedback(state, s, reviewPlayer, reviewNow);
  assert.ok(state.notices.some((n) => n.title === "OPPONENT TAKES THE LEAD!"));
  s.players[0]!.score = 300;
  s.match!.revision++;
  state = advanceFeedback(state, s, reviewPlayer, reviewNow);
  assert.ok(state.notices.some((n) => n.title === "NECK AND NECK!"));
  s.players[0]!.score = 400;
  s.match!.revision++;
  s.own!.streak = 3;
  s.match!.ends_at = new Date(reviewNow + 30000).toISOString();
  state = advanceFeedback(state, s, reviewPlayer, reviewNow);
  assert.ok(state.notices.some((n) => n.title === "YOU TAKE THE LEAD!"));
  assert.ok(state.notices.some((n) => n.title === "3 ANSWER STREAK!"));
  assert.equal(
    state.notices.filter((n) => n.title === "FINAL 30 SECONDS").length,
    1,
  );
  state = advanceFeedback(state, s, reviewPlayer, reviewNow + 200);
  assert.equal(
    state.notices.filter((n) => n.title === "FINAL 30 SECONDS").length,
    1,
  );
  s.own!.streak = 5;
  state = advanceFeedback(state, s, reviewPlayer, reviewNow + 300);
  assert.ok(state.notices.some((n) => n.title === "5 ANSWER STREAK!"));
  assert.equal(s.players[0]!.score, 400);
});
test("Blackout renders an inert, disabled question and submit for the full server interval", () => {
  const s = reviewSnapshot("Blackout");
  const render = (now: number) =>
    renderToStaticMarkup(
      createElement(TimeQuestionPanel, {
        snapshot: s,
        now,
        busy: false,
        onAnswer: () => {
          throw new Error("Should not submit");
        },
      }),
    );
  assert.ok(isBlackoutActive(s, reviewNow + 5499));
  const locked = render(reviewNow + 5499);
  assert.match(locked, /inert=""/);
  assert.match(locked, /<fieldset disabled=""/);
  const overlay = renderToStaticMarkup(
    createElement(ArenaEffects, {
      snapshot: s,
      now: reviewNow + 5499,
      notices: [],
    }),
  );
  assert.doesNotMatch(overlay, /BLACKOUT!/);
  assert.doesNotMatch(overlay, /BLACKOUT!|ANSWERS LOCKED/);
  assert.ok(!locked.includes("DISMISS"));
  assert.ok(!isBlackoutActive(s, reviewNow + 5500));
  const restored = render(reviewNow + 5500);
  assert.ok(!restored.includes('inert=""'));
  assert.ok(!restored.includes('<fieldset disabled=""'));
  assert.ok(!restored.includes("BLACKOUT!"));
});

test("a confirmed Shield block suppresses the paired activation for both players, while a separate attack lands", () => {
  const s = reviewSnapshot("Item Battle");
  for (const kind of ["blackout", "shuffle"] as const) {
    const title = kind.toUpperCase();
    for (const own of [true, false]) {
      const previous = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
      const used = {
        id: "used", kind: "item_used", actor: own ? reviewPlayer : "peer",
        target: own ? "peer" : reviewPlayer, item_kind: kind,
        item_id: own ? "manual-item" : null, at: s.server_now, sequence: 2,
      };
      s.events = [
        { ...used, id: "blocked", kind: "shield_blocked", sequence: 1 },
        used,
        { ...used, id: "landed", item_id: own ? "another-item" : null, sequence: 3 },
      ];
      let state = advanceFeedback(previous, s, reviewPlayer, reviewNow);
      assert.equal(state.banner?.notice.title, "ATTACK BLOCKED!");
      assert.deepEqual(state.pending.map((n) => n.title), [`${title} ${own ? "HIT" : "INCOMING"}!`]);
      state = advanceFeedback(state, s, reviewPlayer, reviewNow + battleNoticeDuration);
      assert.equal(state.banner?.notice.id, "landed");
      assert.equal(advanceFeedback(state, s, reviewPlayer, reviewNow + 2 * battleNoticeDuration).banner, null);
      s.events = [];
    }
  }
});

test("a burst of distinct confirmed events displays each banner once for its full interval", () => {
  const s = reviewSnapshot("Item Battle");
  let state = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
  const common = { actor: reviewPlayer, target: reviewPlayer, at: s.server_now };
  s.events = [
    { ...common, id: "receipt", kind: "item_acquired", item_kind: "double_points" },
    { ...common, id: "boost", kind: "item_used", item_kind: "double_points" },
    { ...common, id: "shield-award", kind: "item_acquired", item_kind: "shield", item_id: "shield" },
    { ...common, id: "shield-activation", kind: "item_used", item_kind: "shield", item_id: "shield" },
  ];
  for (const [index, title] of ["DOUBLE POINTS ACTIVE!", "SHIELD ACTIVATED!", "ITEM RECEIVED!"].entries()) {
    const now = reviewNow + index * battleNoticeDuration;
    state = advanceFeedback(state, s, reviewPlayer, now);
    assert.equal(state.banner?.notice.title, title);
    assert.equal(advanceFeedback(state, s, reviewPlayer, now + battleNoticeDuration - 1).banner, state.banner);
  }
  assert.equal(advanceFeedback(state, s, reviewPlayer, reviewNow + 3 * battleNoticeDuration).banner, null);
});

test('automatic Shield indicator follows the authoritative timestamp, not blocked-event counts',()=>{
 const s=reviewSnapshot('Shield');
 assert.equal(shieldRemainingMs(s,reviewNow),20000);
 s.events=[{id:'blocked',actor:'peer',target:reviewPlayer,kind:'shield_blocked',at:s.server_now,item_kind:'blackout'}];
 assert.equal(shieldRemainingMs(s,reviewNow+10000),10000);
 assert.equal(shieldRemainingMs(s,reviewNow+20000),0);
});

test("answer notices and milestones show the actual server award and multiplier", () => {
  for (const stage of ["Normal", "Item Battle"] as const) {
    for (const points of [100, 150, 200, 250, 300, 0]) {
      const s = reviewSnapshot(stage);
      const previous = advanceFeedback(emptyFeedback, s, reviewPlayer, reviewNow);
      s.feedback = {
        id: `award-${points}`,
        correct: points > 0,
        awarded_points: points,
        explanation: "Synthetic explanation",
        at: s.server_now,
      };
      s.players[0]!.streak = 3;
      s.players[0]!.streak_multiplier = 1.3;
      const next = advanceFeedback(previous, s, reviewPlayer, reviewNow);
      assert.equal(
        next.notices.find((n) => n.id === `answer:award-${points}`)!.title,
        `${points ? "CORRECT" : "INCORRECT"} · +${points}`,
      );
      assert.equal(
        next.notices.find((n) => n.id.startsWith("streak:"))!.detail,
        "1.3× points",
      );
    }
    const s = reviewSnapshot(stage);
    s.question!.base_points = 300;
    const html = renderToStaticMarkup(
      createElement(TimeQuestionPanel, { snapshot: s, now: reviewNow, busy: false, onAnswer: () => {} }),
    );
    assert.match(html, /300 POINTS/);
  }
});
