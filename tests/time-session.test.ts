import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { useTimeSession } from "../src/features/time-attack/use-time-session";
import type { TimeSnapshot } from "../src/features/time-attack/types";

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
  const exports: { useTimeSession?: typeof useTimeSession } = {};
  const source = readFileSync(
    new URL("../src/features/time-attack/use-time-session.ts", import.meta.url),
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
    return exports.useTimeSession!();
  }
  const session = render();
  const cleanups = effects.map((fn) => fn());
  initial = false;
  return {
    session,
    render,
    requestCount: () => requests.length,
    respond(index: number, value: unknown, status = 200) {
      requests[index]!(Response.json(value, { status }));
    },
    unmount() {
      for (const fn of cleanups) fn?.();
    },
  };
}

const empty: TimeSnapshot = {
  server_now: "2095-01-10T00:00:00Z",
  match: null,
  players: [],
  legacy_active: false,
};
function state(revision: number): TimeSnapshot {
  return {
    ...empty,
    match: {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      mode: "items",
      duration_seconds: 210,
      status: "active",
      created_at: empty.server_now,
      started_at: empty.server_now,
      ends_at: "2095-01-10T00:03:00Z",
      finalized_at: null,
      revision,
      result: null,
    },
  };
}
test("Time Attack ignores a superseded GET error after a newer successful command", async () => {
  const h = harness();
  const old = h.session.refresh();
  const next = h.session.command({
    action: "matchmake",
    mode: "items",
    duration_seconds: 210,
  });
  h.respond(1, state(2));
  await next;
  h.respond(0, { error: "Old response" }, 401);
  await old;
  assert.equal(h.render().error, null);
  assert.equal(h.render().snapshot?.match?.revision, 2);
  h.unmount();
});
test("Time Attack repeated clicks send one pending command, and unmounted replies are ignored", async () => {
  const h = harness();
  const a = h.session.command({
    action: "matchmake",
    mode: "items",
    duration_seconds: 210,
  });
  const b = h.session.command({
    action: "matchmake",
    mode: "items",
    duration_seconds: 210,
  });
  assert.equal(h.requestCount(), 1);
  await b;
  h.unmount();
  h.respond(0, state(1));
  await a;
  assert.equal(h.render().snapshot, null);
});
test("older or duplicated Realtime snapshot revisions cannot roll back current progress", async () => {
  const h = harness();
  let p = h.session.refresh();
  h.respond(0, state(3));
  await p;
  p = h.render().refresh();
  h.respond(1, state(2));
  await p;
  assert.equal(h.render().snapshot?.match?.revision, 3);
  h.unmount();
});
test("a committed deadline snapshot is accepted even when the late command returns 409", async () => {
  const h = harness();
  const start = h.session.refresh();
  h.respond(0, state(1));
  await start;
  const command = h
    .render()
    .command({
      action: "item",
      match_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      item_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
  const final = state(2);
  final.match!.status = "completed";
  final.rejection = "Match has ended";
  h.respond(1, final, 409);
  await command;
  assert.equal(h.render().snapshot?.match?.status, "completed");
  assert.equal(h.render().completedId, final.match!.id);
  h.unmount();
});
