// Run against a local `npm run start -- --hostname 127.0.0.1 --port 3009` after build.
// Read-only requests; this intentionally cannot target hosted environments.
import { test } from "node:test";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3009";
test("direct production preview requests, query variants, slash and RSC all render not found", async () => {
  for (const [path, headers] of [
    ["/dev/battle-preview", {}],
    ["/dev/season-preview", {}],
    ["/dev/time-attack-preview", {}],
    ["/dev/time-attack-preview?state=blackout", { RSC: "1" }],
    ["/data/calculus_arena_unit1_3_question_bank.json", {}],
    ["/dev/season-preview?mode=teacher", {}],
    ["/dev/battle-preview?state=victory", {}],
    ["/dev/battle-preview/", {}],
    ["/dev/battle-preview", { RSC: "1" }],
  ]) {
    const response = await fetch(base + path, { headers });
    const body = await response.text();
    if (headers.RSC && response.status === 200) {
      assert.match(response.headers.get("content-type") ?? "", /^text\/x-component\b/, path);
      assert.match(body, /NEXT_HTTP_ERROR_FALLBACK;404/, path);
    } else {
      assert.equal(response.status, 404, path);
    }
    for (const marker of [
      "PREVIEW_VECTOR_01",
      "SEASON_REVIEW_FIXTURE",
      "TIME_ATTACK_REVIEW_FIXTURE",
      "PLAY DEMO",
      "Synthetic players and results",
    ])
      assert.ok(!body.includes(marker), marker);
  }
});
test("production landing remains available and the real Battle route remains protected", async () => {
  const home = await fetch(base + "/");
  assert.equal(home.status, 200);
  const battle = await fetch(base + "/battle", { redirect: "manual" });
  assert.equal(battle.status, 307);
  assert.ok(battle.headers.get("location")?.includes("/login"));
  const time = await fetch(base + "/api/time-attack");
  assert.ok([401, 503].includes(time.status));
  const api = await fetch(base + "/api/battle");
  assert.ok(
    [401, 503].includes(api.status),
    "Real API must deny unauthenticated/unconfigured access",
  );
});
