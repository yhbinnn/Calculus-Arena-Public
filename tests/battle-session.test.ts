import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { useBattleSession } from "../src/features/battle/use-battle-session";
import type { BattleSnapshot } from "../src/features/battle/types";
import { opponentAdvance } from "../src/features/battle/mechanics";

// Execute the real hook with a deterministic hook/network scheduler. This isolates
// response ordering; it does not claim to test React rendering or hosted Realtime.
function harness() {
  const slots: unknown[] = [];
  const effects: (() => void | (() => void))[] = [];
  const requests: ((response: Response) => void)[] = [];
  let cursor = 0;
  let initial = true;
  const react = {
    useState(value: unknown) {
      const index = cursor++;
      if (initial) slots[index] = value;
      return [
        slots[index],
        (next: unknown) => {
          slots[index] = next;
        },
      ];
    },
    useRef(value: unknown) {
      const index = cursor++;
      if (initial) slots[index] = { current: value };
      return slots[index];
    },
    useCallback<T>(fn: T) {
      return fn;
    },
    useEffect(fn: () => void | (() => void)) {
      if (initial) effects.push(fn);
    },
  };
  const exports: { useBattleSession?: typeof useBattleSession } = {};
  const source = readFileSync(
    new URL("../src/features/battle/use-battle-session.ts", import.meta.url),
    "utf8",
  );
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require: (id: string) => {
        if (id === "react") return react;
        if (id === "./mechanics") return { opponentAdvance };
        if (id === "@/lib/supabase/client")
          return {
            createClient: () => {
              throw new Error("Unexpected subscription");
            },
          };
        throw new Error(`Unexpected import: ${id}`);
      },
      fetch: () => new Promise<Response>((resolve) => requests.push(resolve)),
      AbortSignal,
      performance,
      setTimeout: () => 1,
      setInterval: () => 1,
      clearTimeout: () => {},
      clearInterval: () => {},
      window: { addEventListener() {}, removeEventListener() {} },
      document: { addEventListener() {}, removeEventListener() {} },
    },
  );
  function render() {
    cursor = 0;
    return exports.useBattleSession!("11111111-1111-4111-8111-111111111111");
  }
  const session = render();
  const cleanups = effects.map((fn) => fn());
  initial = false;
  return {
    session,
    render,
    respond(index: number, value: unknown, status = 200) {
      requests[index]!(Response.json(value, { status }));
    },
    unmount() {
      for (const fn of cleanups) fn?.();
    },
  };
}
const empty: BattleSnapshot = {
  server_now: "2026-10-04T00:00:00Z",
  match: null,
  players: [],
};

test("a superseded GET 401 cannot expire a newer successful mutation", async () => {
  const h = harness();
  const old = h.session.refresh();
  const current = h.session.mutate("matchmaking", {});
  h.respond(1, empty);
  await current;
  h.respond(0, { error: "Old session expired" }, 401);
  await old;
  assert.equal(h.render().expired, false);
  assert.equal(h.render().error, null);
  h.unmount();
});

test("superseded or unmounted responses cannot be returned as restored progress", async () => {
  const h = harness();
  const old = h.session.refresh();
  const current = h.session.mutate("matchmaking", {});
  h.respond(1, empty);
  await current;
  h.respond(0, empty);
  assert.equal(await old, null);
  const leaving = h.session.mutate("cancel", {});
  h.unmount();
  h.respond(2, empty);
  assert.equal(await leaving, null);
});

function matchState(status: "active" | "completed"): BattleSnapshot {
  return {
    ...empty,
    match: {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status,
      created_at: "2026-10-04T00:00:00Z",
      started_at: "2026-10-04T00:00:00Z",
      completed_at: status === "completed" ? "2026-10-04T00:01:00Z" : null,
      winner_user_id: null,
      result_finalized: status === "completed",
      revision: status === "completed" ? 2 : 1,
      question_ids: [
        "battle-q1",
        "battle-q2",
        "battle-q3",
        "battle-q4",
        "battle-q5",
      ],
      result:
        status === "completed"
          ? { winner: null, players: [], questions: [] }
          : null,
    },
  };
}
test("restoring the last completed battle does not force the results screen over the new lobby", async () => {
  const h = harness();
  const restore = h.session.refresh();
  h.respond(0, matchState("completed"));
  await restore;
  assert.equal(h.render().completedInSession, null);
  assert.equal(h.render().snapshot?.match?.status, "completed");
  h.unmount();
});
test("finishing in-session opens results once; closing them survives polling without resurrecting the old result", async () => {
  const h = harness();
  const start = h.session.refresh();
  h.respond(0, matchState("active"));
  await start;
  const end = h.render().refresh();
  h.respond(1, matchState("completed"));
  await end;
  assert.equal(
    h.render().completedInSession,
    matchState("completed").match!.id,
  );
  h.render().dismissCompletion();
  const poll = h.render().refresh();
  h.respond(2, matchState("completed"));
  await poll;
  assert.equal(h.render().completedInSession, null);
  h.unmount();
});
test("double NEW BATTLE clicks cannot dispatch a second pending matchmaking request", async () => {
  const h = harness();
  const one = h.session.mutate("matchmaking", {});
  assert.equal(await h.render().mutate("matchmaking", {}), null);
  h.respond(0, empty);
  await one;
  assert.equal(h.render().busy, false);
  h.unmount();
});
