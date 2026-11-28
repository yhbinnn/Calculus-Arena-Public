import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BattleProgression } from "../src/components/battle/battle-progression";
import { BattleRivalry } from "../src/components/battle/battle-rivalry";
import { BattleRematch } from "../src/components/battle/battle-rematch";
import { BattleOpponent } from "../src/components/battle/battle-opponent";
import { A, B } from "./helpers/battle-db";
import type { RematchRequest } from "../src/features/battle/types";

test("result presentation shows server rewards, level up, best momentum and only newly earned badges", () => {
  const html = renderToStaticMarkup(
    createElement(BattleProgression, {
      result: {
        xp_earned: 75,
        xp_before: 150,
        total_xp: 225,
        level_before: 1,
        level_after: 2,
        max_momentum: 3,
        new_achievements: ["speed_demon"],
      },
    }),
  );
  for (const label of [
    "+75 XP",
    "LEVEL UP",
    "BEST MOMENTUM",
    "x3",
    "Speed Demon",
  ])
    assert.ok(html.includes(label), label);
  assert.ok(!html.includes("First Blood"));
  const old = renderToStaticMarkup(
    createElement(BattleProgression, { result: undefined }),
  );
  assert.ok(!old.includes("+50"));
  assert.ok(old.includes("after the game-mechanics update"));
});
test("rivalry presentation orients canonical records for either participant", () => {
  const record = {
    player_a: A,
    player_b: B,
    wins_a: 3,
    wins_b: 2,
    draws: 1,
    total_matches: 6,
    last_played: null,
  };
  assert.ok(
    renderToStaticMarkup(
      createElement(BattleRivalry, { record, playerId: A }),
    ).includes("3 — 2"),
  );
  assert.ok(
    renderToStaticMarkup(
      createElement(BattleRivalry, { record, playerId: B }),
    ).includes("2 — 3"),
  );
});
test("rematch presentation separates incoming acceptance from the requester's waiting state", () => {
  const request: RematchRequest = {
    source_match_id: A,
    requester_id: A,
    opponent_id: B,
    status: "requested",
    created_at: "2026-10-08T00:00:00Z",
    expires_at: "2026-10-08T00:01:00Z",
    accepted_match_id: null,
  };
  const props = { request, pending: false, onDecision: () => {} };
  const incoming = renderToStaticMarkup(
    createElement(BattleRematch, { ...props, playerId: B }),
  );
  assert.ok(incoming.includes("ACCEPT"));
  assert.ok(incoming.includes("DECLINE"));
  const own = renderToStaticMarkup(
    createElement(BattleRematch, { ...props, playerId: A }),
  );
  assert.ok(own.includes("Waiting for your opponent"));
  assert.ok(!own.includes(">ACCEPT<"));
});
test("equipped title appears in participant presentation but stays off the compact question view", () => {
  const participant = {
    id: A,
    nickname: "Fixture",
    rating: 1000,
    hasPhoto: false,
    kind: "student" as const,
    titleId: "perfect_run" as const,
  };
  assert.ok(
    renderToStaticMarkup(
      createElement(BattleOpponent, { participant, label: "You" }),
    ).includes("Perfect Solver"),
  );
  assert.ok(
    !renderToStaticMarkup(
      createElement(BattleOpponent, {
        participant,
        label: "You",
        compact: true,
      }),
    ).includes("Perfect Solver"),
  );
});

test("rematch expiry uses the server-adjusted clock and removes stale acceptance controls", () => {
  const request: RematchRequest = {
    source_match_id: A,
    requester_id: A,
    opponent_id: B,
    status: "requested",
    created_at: "2026-10-08T00:00:00Z",
    expires_at: "2026-10-08T00:01:00Z",
    accepted_match_id: null,
  };
  const props = { request, playerId: B, pending: false, onDecision: () => {} };
  const live = renderToStaticMarkup(
    createElement(BattleRematch, {
      ...props,
      serverNow: Date.parse("2026-10-08T00:00:25Z"),
    }),
  );
  assert.ok(live.includes("35s remaining"));
  assert.ok(live.includes(">ACCEPT<"));
  const expired = renderToStaticMarkup(
    createElement(BattleRematch, {
      ...props,
      serverNow: Date.parse(request.expires_at),
    }),
  );
  assert.ok(expired.includes("Rematch request expired"));
  assert.ok(!expired.includes(">ACCEPT<"));
  assert.ok(!expired.includes(">DECLINE<"));
});
