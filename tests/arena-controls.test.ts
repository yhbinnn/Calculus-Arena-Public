import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  itemDisabledReason,
  itemHotkeySlot,
} from "../src/components/time-attack/item-controls";
import {
  reviewSnapshot,
  reviewNow,
  reviewPlayer,
} from "../src/dev/time-attack-preview/fixtures";
import { TimeHUD } from "../src/components/time-attack/hud";
import { BattleNotices } from "../src/components/time-attack/battle-notices";
import { ArenaEffects } from "../src/components/time-attack/arena-effects";
import { eventNotice } from "../src/features/time-attack/feedback";
const key = (value: string) => ({
  key: value,
  repeat: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  defaultPrevented: false,
});
test("Q/E dispatch only unmodified fresh keys outside editable controls", () => {
  assert.equal(itemHotkeySlot(key("q"), false), 0);
  assert.equal(itemHotkeySlot(key("Q"), false), 0);
  assert.equal(itemHotkeySlot(key("e"), false), 1);
  assert.equal(itemHotkeySlot(key("E"), false), 1);
  assert.equal(itemHotkeySlot(key("r"), false), null);
  assert.equal(itemHotkeySlot(key("ㄱ"), false, "KeyR"), null);
  assert.equal(itemHotkeySlot(key("x"), false), null);
  assert.equal(itemHotkeySlot(key("q"), true), null);
  for (const flag of [
    "repeat",
    "altKey",
    "ctrlKey",
    "metaKey",
    "isComposing",
    "defaultPrevented",
  ] as const)
    assert.equal(itemHotkeySlot({ ...key("q"), [flag]: true }, false), null);
});
test("physical Q/E work with Korean/IME input outside editors, with key fallback only when code is unavailable", () => {
  assert.equal(itemHotkeySlot(key("ㅂ"), false, "KeyQ"), 0);
  assert.equal(itemHotkeySlot(key("ㄷ"), false, "KeyE"), 1);
  const composing = { ...key("Process"), isComposing: true };
  assert.equal(itemHotkeySlot(composing, false, "KeyQ"), 0);
  assert.equal(itemHotkeySlot(composing, false, "KeyE"), 1);
  assert.equal(itemHotkeySlot(composing, true, "KeyQ"), null);
  assert.equal(itemHotkeySlot(composing, true, "KeyE"), null);
  assert.equal(itemHotkeySlot(key("q"), false, "KeyA"), null);
  assert.equal(itemHotkeySlot(key("q"), false, "Unidentified"), 0);
  assert.equal(
    itemHotkeySlot({ ...key("q"), repeat: true }, false, "KeyQ"),
    null,
  );
  assert.equal(
    itemHotkeySlot({ ...key("q"), ctrlKey: true }, false, "KeyQ"),
    null,
  );
});
test("pointer and keyboard share the same pending, deadline, protection and defense gates", () => {
  const s = reviewSnapshot("Item Battle");
  assert.equal(itemDisabledReason(s, reviewNow, 0, false), "");
  assert.match(itemDisabledReason(s, reviewNow, 0, true), /pending/);
  assert.match(
    itemDisabledReason(s, Date.parse(s.match!.ends_at!), 0, false),
    /not active/,
  );
  s.opponent_status!.protected_until = new Date(reviewNow + 1000).toISOString();
  assert.match(itemDisabledReason(s, reviewNow, 0, false), /protected/);
  assert.equal(itemDisabledReason(s, reviewNow, 1, false), "");
  s.own!.shield = true;
  assert.equal(itemDisabledReason(s, reviewNow, 1, false), "");
  s.own!.inventory[1]!.kind = "reflect";
  s.own!.reflect = true;
  assert.match(itemDisabledReason(s, reviewNow, 1, false), /retired/);
  s.own!.inventory[1]!.kind = "fifty_fifty";
  s.question!.fifty_used = true;
  assert.match(itemDisabledReason(s, reviewNow, 1, false), /Already/);
  s.own!.inventory = [];
  assert.match(itemDisabledReason(s, reviewNow, 0, false), /Empty/);
});
test("Blackout does not invent a new item prohibition beyond the existing game rules", () => {
  const s = reviewSnapshot("Blackout");
  assert.equal(itemDisabledReason(s, reviewNow, 1, false), "");
});
test("HUD renders both exact scores and the official remaining time", () => {
  const html = renderToStaticMarkup(
    createElement(TimeHUD, {
      snapshot: reviewSnapshot("Item Battle"),
      playerId: reviewPlayer,
      now: reviewNow,
    }),
  );
  assert.match(html, /3:03/);
  assert.match(html, />500</);
  assert.match(html, />300</);
  assert.match(html, /YOU LEAD/);
});

test("active HUD shows the persisted question pool and defaults old snapshots to All Units", () => {
  for (const scope of [null, 1, 2, 3, 4] as const) {
    const snapshot = reviewSnapshot("Item Battle");
    snapshot.match!.unit_scope = scope;
    const html = renderToStaticMarkup(createElement(TimeHUD, { snapshot, playerId: reviewPlayer, now: reviewNow }));
    assert.ok(html.includes(scope === null ? "All Units" : `Unit ${scope} only`));
  }
});
test("overlay feed expires, caps at three events, and has no expanding dashboard log", () => {
  const s = reviewSnapshot("Item Battle");
  s.events = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    actor: reviewPlayer,
    target: null,
    kind: "item_used",
    item_kind: "shield",
    at: new Date(reviewNow - i * 1000).toISOString(),
  }));
  const render = (now: number) =>
    renderToStaticMarkup(
      createElement(BattleNotices, {
        snapshot: s,
        playerId: reviewPlayer,
        notices: [],
        now,
      }),
    );
  const html = render(reviewNow);
  assert.equal((html.match(/combat-feed-entry/g) ?? []).length, 3);
  assert.ok(!html.includes("<details"));
  assert.ok(!render(reviewNow + 9000).includes("combat-feed-entry"));
});
test("major impact overlays identify blocked and reflected attacks without emitting game commands", () => {
  const s = reviewSnapshot("Reflected"),
    notice = eventNotice(s.events![0]!, reviewPlayer)!;
  const html = renderToStaticMarkup(
    createElement(ArenaEffects, {
      snapshot: s,
      now: reviewNow,
      notices: [notice],
    }),
  );
  assert.match(html, /combat-reflect-impact/);
  assert.match(notice.detail, /original attacker/);
});
