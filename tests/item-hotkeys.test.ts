import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as controls from "../src/components/time-attack/item-controls";
import type { useItemControls } from "../src/components/time-attack/use-item-controls";
import type { useTimeSession } from "../src/features/time-attack/use-time-session";
import {
  advanceFeedback,
  emptyFeedback,
} from "../src/features/time-attack/feedback";
import {
  reviewNow,
  reviewPlayer,
  reviewSnapshot,
} from "../src/dev/time-attack-preview/fixtures";
import type { TimeSnapshot } from "../src/features/time-attack/types";

test("receiving manual items never activates them; only an explicit Q/E gesture sends their IDs",()=>{
 for(const kind of ['blackout','shuffle','double_points','fifty_fifty'] as const) {
  const h=harness(),snapshot=reviewSnapshot('Item Battle');
  snapshot.own!.inventory=[{id:`received-${kind}`,kind}];snapshot.match!.revision++;
  snapshot.events=[{id:`award-${kind}`,actor:reviewPlayer,target:reviewPlayer,kind:'item_acquired',item_kind:kind,at:snapshot.server_now}];
  h.render({snapshot});assert.deepEqual(h.calls,[]);
  assert.equal(h.key('q','KeyQ'),true);assert.deepEqual(h.calls,[`received-${kind}`]);
  h.unmount();
 }
 const h=harness(),snapshot=reviewSnapshot('Item Battle');
 snapshot.own!.inventory=[{id:'legacy-shield',kind:'shield'}];
 h.render({snapshot});assert.equal(h.key('q','KeyQ'),false);assert.deepEqual(h.calls,[]);h.unmount();
});

test("cached Freeze instances cannot capture Q/E or consume a remaining item twice",()=>{
 const h=harness();
 const snapshot=reviewSnapshot("Item Battle");
 snapshot.own!.inventory=[{id:"retired-freeze",kind:"freeze"},{id:"remaining-blackout",kind:"blackout"}];
 h.render({snapshot});
 assert.equal(h.activate(0,"retired-freeze"),false);
 assert.equal(h.key("q","KeyQ"),true);
 assert.equal(h.key("q","KeyQ"),false);
 assert.deepEqual(h.calls,["remaining-blackout"]);
 h.unmount();
});

// Execute the real control/session hooks with a deterministic commit/network
// scheduler, following the existing session regression harness. DOM focus is
// represented by small target doubles; this does not claim hosted gameplay.
class Target {
  ownerDocument!: { body: Target };
  constructor(
    public dialog: Target | null = null,
    public editing = false,
  ) {}
  hidden = false;
  closest(selector: string): Target | null {
    if (selector.includes("aria-hidden")) return this.hidden ? this : null;
    if (selector.includes('role="dialog"')) return this.dialog;
    return this.editing ? this : null;
  }
  contains(target: Target) {
    return target.dialog === this;
  }
}
type Effect = () => void | (() => void);
type Cell = {
  value?: unknown;
  deps?: unknown[];
  cleanup?: () => void;
  effect?: Effect;
};
function harness(withSession = false) {
  const cells: Cell[] = [],
    layouts: Effect[] = [],
    effects: Effect[] = [];
  let cursor = 0;
  const nextCell = () => cells[cursor++] ?? (cells[cursor - 1] = {});
  function schedule(queue: Effect[], fn: Effect, deps?: unknown[]) {
    const cell = nextCell();
    if (
      !cell.effect ||
      !deps ||
      deps.some((v, i) => !Object.is(v, cell.deps?.[i]))
    )
      queue.push(() => {
        cell.cleanup?.();
        cell.deps = deps;
        cell.effect = fn;
        const cleanup = fn();
        cell.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      });
  }
  const react = {
    useRef(value: unknown) {
      const cell = nextCell();
      if (!("value" in cell)) cell.value = { current: value };
      return cell.value;
    },
    useState(value: unknown) {
      const cell = nextCell();
      if (!("value" in cell)) cell.value = value;
      return [
        cell.value,
        (next: unknown) => {
          cell.value = next;
        },
      ];
    },
    useCallback<T>(fn: T, deps: unknown[]) {
      const cell = nextCell();
      if (
        !("value" in cell) ||
        deps.some((v, i) => !Object.is(v, cell.deps?.[i]))
      ) {
        cell.value = fn;
        cell.deps = deps;
      }
      return cell.value;
    },
    useLayoutEffect: (fn: Effect, deps?: unknown[]) =>
      schedule(layouts, fn, deps),
    useEffect: (fn: Effect, deps?: unknown[]) => schedule(effects, fn, deps),
  };
  const listeners = new Map<string, Set<(event: KeyboardEvent) => void>>();
  const window = {
    addEventListener(type: string, handler: (e: KeyboardEvent) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(handler);
    },
    removeEventListener(type: string, handler: (e: KeyboardEvent) => void) {
      listeners.get(type)?.delete(handler);
    },
  };
  const requests: {
    url: string;
    init?: RequestInit;
    respond: (r: Response) => void;
  }[] = [];
  const pending: Promise<void>[] = [];
  function load(path: string) {
    const exports: Record<string, unknown> = {};
    runInNewContext(
      ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
      {
        exports,
        require(id: string) {
          if (id === "react") return react;
          if (id === "./item-controls") return controls;
          if (id === "@/lib/supabase/client")
            return {
              createClient() {
                throw new Error("No hosted subscription in test");
              },
            };
          throw new Error(`Unexpected import: ${id}`);
        },
        window,
        document: { addEventListener() {}, removeEventListener() {} },
        Element: Target,
        fetch: (url: string, init?: RequestInit) =>
          new Promise<Response>((respond) =>
            requests.push({ url, init, respond }),
          ),
        AbortSignal,
        performance,
        setTimeout: () => 1,
        setInterval: () => 1,
        clearTimeout() {},
        clearInterval() {},
      },
    );
    return exports;
  }
  const controlsHook = load("../src/components/time-attack/use-item-controls.ts")
    .useItemControls as typeof useItemControls;
  const sessionHook = withSession
    ? (load("../src/features/time-attack/use-time-session.ts")
        .useTimeSession as typeof useTimeSession)
    : null;
  const arena = new Target();
  arena.dialog = arena;
  const root = new Target(arena),
    focus = new Target(arena);
  const body = new Target();
  root.ownerDocument = { body };
  const trayRef = { current: root as unknown as HTMLElement | null };
  const calls: string[] = [];
  let state = {
    snapshot: reviewSnapshot("Item Battle"),
    now: reviewNow,
    busy: false,
    blocked: false,
    onUse: (id: string) => {
      calls.push(id);
    },
  };
  let session: ReturnType<typeof useTimeSession> | null = null;
  let activate!: ReturnType<typeof useItemControls>;
  function render(changes: Partial<typeof state> = {}) {
    state = { ...state, ...changes };
    cursor = 0;
    session = sessionHook?.() ?? null;
    activate = controlsHook({
      ...state,
      trayRef,
      ...(session
        ? {
            snapshot: session.snapshot ?? state.snapshot,
            now: session.now || reviewNow,
            busy: session.busy,
            onUse: (id: string) => {
              pending.push(
                session!.command({
                  action: "item",
                  match_id: session!.snapshot!.match!.id,
                  item_id: id,
                }),
              );
            },
          }
        : {}),
    });
    for (const fn of layouts.splice(0)) fn();
    for (const fn of effects.splice(0)) fn();
    return activate;
  }
  render();
  return {
    arena,
    root,
    focus,
    body,
    calls,
    requests,
    pending,
    render,
    get session() {
      return session!;
    },
    get activate() {
      return activate;
    },
    listenerCount: () => listeners.get("keydown")?.size ?? 0,
    key(
      key: string,
      code = "",
      options: Partial<KeyboardEvent> = {},
      target = focus,
    ) {
      let prevented = false;
      const e = {
        key,
        code,
        repeat: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        defaultPrevented: false,
        isComposing: false,
        ...options,
        target,
        preventDefault() {
          prevented = true;
        },
      } as unknown as KeyboardEvent;
      for (const fn of listeners.get("keydown") ?? []) fn(e);
      return prevented;
    },
    replayEffects() {
      for (const cell of cells)
        if (cell.effect) {
          cell.cleanup?.();
          const cleanup = cell.effect();
          cell.cleanup = typeof cleanup === "function" ? cleanup : undefined;
        }
    },
    unmount() {
      for (const cell of cells) cell.cleanup?.();
      trayRef.current = null;
    },
  };
}

test("keydown Q/E and pointer activation use the same current item IDs; repeats and modifiers do nothing", () => {
  const h = harness(),
    s = reviewSnapshot("Item Battle");
  h.key("q", "KeyQ");
  h.key("E", "KeyE");
  h.activate(0);
  h.activate(1);
  assert.deepEqual(h.calls, [
    s.own!.inventory[0]!.id,
    s.own!.inventory[1]!.id,
  ]);
  for (const options of [
    { repeat: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { defaultPrevented: true },
  ])
    assert.equal(h.key("q", "KeyQ", options), false);
  assert.equal(h.calls.length, 2);
  h.unmount();
});
test("Korean/IME physical keys work in the arena and do not intercept editable targets or another modal", () => {
  const h = harness();
  assert.equal(h.key("ㅂ", "KeyQ"), true);
  assert.equal(h.key("Process", "KeyE", { isComposing: true }), true);
  assert.equal(
    h.key("Process", "KeyQ", { isComposing: true }, new Target(h.arena, true)),
    false,
  );
  assert.equal(h.key("q", "KeyQ", {}, new Target(new Target())), false);
  assert.equal(h.key("q", "KeyQ", {}, new Target()), false);
  assert.equal(h.calls.length, 2);
  h.unmount();
});
test("keyboard control resumes when modal/question focus restoration briefly targets body", () => {
  const h = harness();
  assert.equal(h.key("q", "KeyQ", {}, h.body), true);
  h.render({ blocked: true });
  assert.equal(h.key("q", "KeyQ", {}, h.body), false);
  h.render({ blocked: false });
  assert.equal(h.key("E", "KeyE", {}, h.body), true);
  h.root.hidden = true;
  assert.equal(h.key("q", "KeyQ", {}, h.body), false);
  assert.equal(h.calls.length, 2);
  h.unmount();
});
test("shared activation rejects empty, inactive, expired, busy, blocked and protected/armed states", () => {
  const h = harness();
  for (const stage of [
    "Waiting",
    "Ready",
    "Countdown",
    "Normal",
    "Victory",
  ] as const) {
    h.render({ snapshot: reviewSnapshot(stage) });
    assert.equal(h.activate(0), false);
    assert.equal(h.key("q", "KeyQ"), false);
  }
  h.render({ snapshot: reviewSnapshot("Item Battle"), busy: true });
  assert.equal(h.activate(0), false);
  h.render({ busy: false, blocked: true });
  assert.equal(h.key("q", "KeyQ"), false);
  h.render({
    blocked: false,
    now: Date.parse(reviewSnapshot("Item Battle").match!.ends_at!),
  });
  assert.equal(h.activate(0), false);
  const s = reviewSnapshot("Item Battle");
  s.own!.inventory = [];
  h.render({ snapshot: s, now: reviewNow });
  assert.equal(h.key("E", "KeyE"), false);
  const protectedState = reviewSnapshot("Item Battle");
  protectedState.opponent_status!.protected_until = new Date(
    reviewNow + 1000,
  ).toISOString();
  protectedState.own!.shield = true;
  protectedState.own!.double_points = true;
  h.render({ snapshot: protectedState });
  assert.equal(h.activate(0), false);
  assert.equal(h.activate(1), false);
  h.root.hidden = true;
  h.render({ snapshot: reviewSnapshot("Item Battle") });
  assert.equal(h.activate(0), false);
  assert.equal(h.calls.length, 0);
  h.unmount();
});
test("one stable listener sees newly received/consumed/swapped inventory and callback/clock changes after commits", () => {
  const h = harness(),
    stable = h.activate,
    original = reviewSnapshot("Item Battle");
  const empty = structuredClone(original);
  empty.own!.inventory = [];
  h.render({ snapshot: empty });
  h.key("q", "KeyQ");
  assert.equal(h.calls.length, 0);
  h.render({ snapshot: original });
  h.key("q", "KeyQ");
  const shifted = structuredClone(original);
  shifted.own!.inventory.shift();
  shifted.match!.revision++;
  h.render({ snapshot: shifted });
  h.key("q", "KeyQ");
  const swapped = structuredClone(original);
  swapped.own!.inventory.reverse();
  swapped.match!.revision += 2;
  h.render({
    snapshot: swapped,
    onUse: (id) => {
      h.calls.push(`new:${id}`);
    },
  });
  h.key("E", "KeyE");
  assert.equal(h.activate, stable);
  assert.equal(h.listenerCount(), 1);
  assert.deepEqual(h.calls, [
    original.own!.inventory[0]!.id,
    original.own!.inventory[1]!.id,
    `new:${original.own!.inventory[0]!.id}`,
  ]);
  h.render({ now: Date.parse(original.match!.ends_at!) });
  assert.equal(h.key("q", "KeyQ"), false);
  h.unmount();
});
test("Strict Mode effect replay and unmount cannot duplicate or retain keyboard listeners", () => {
  const h = harness();
  h.replayEffects();
  h.replayEffects();
  assert.equal(h.listenerCount(), 1);
  h.key("q", "KeyQ");
  assert.equal(h.calls.length, 1);
  const stale = h.activate;
  h.unmount();
  assert.equal(h.listenerCount(), 0);
  h.key("q", "KeyQ");
  assert.equal(stale(0), false);
  assert.equal(h.calls.length, 1);
});

test("keyboard and mouse send identical real session requests and server feedback; pending input cannot consume twice", async () => {
  async function run(keyboard: boolean) {
    const h = harness(true),
      initial = reviewSnapshot("Item Battle");
    const restore = h.session.refresh();
    h.requests[0]!.respond(Response.json(initial));
    await restore;
    h.render();
    if (keyboard) h.key("Process", "KeyQ", { isComposing: true });
    else h.activate(0);
    h.key("q", "KeyQ", { repeat: true });
    h.activate(0);
    h.key("q", "KeyQ");
    assert.equal(
      h.requests.length,
      2,
      "only one POST even before the busy render",
    );
    h.render();
    assert.equal(h.activate(1), false);
    const request = h.requests[1]!;
    const body = JSON.parse(request.init!.body as string);
    assert.deepEqual(body, {
      action: "item",
      match_id: initial.match!.id,
      item_id: initial.own!.inventory[0]!.id,
    });
    assert.equal(request.url, "/api/time-attack");
    assert.equal(request.init!.method, "POST");
    const next: TimeSnapshot = structuredClone(initial);
    next.match!.revision++;
    next.own!.inventory.shift();
    next.events = [
      {
        id: "server-use-event",
        actor: reviewPlayer,
        target: initial.players[1]!.user_id,
        kind: "item_used",
        item_id: body.item_id,
        item_kind: "blackout",
        at: next.server_now,
      },
    ];
    request.respond(Response.json(next));
    await Promise.all(h.pending);
    h.render();
    const before = advanceFeedback(
      emptyFeedback,
      initial,
      reviewPlayer,
      reviewNow,
    );
    const feedback = advanceFeedback(
      before,
      h.session.snapshot!,
      reviewPlayer,
      reviewNow,
    );
    assert.equal(
      feedback.notices.find((n) => n.id === "server-use-event")!.sound,
      "used",
    );
    assert.equal(
      h.session.snapshot!.own!.inventory.length,
      initial.own!.inventory.length - 1,
    );
    const result = { body, feedback, events: h.session.snapshot!.events };
    h.unmount();
    return result;
  }
  assert.deepEqual(await run(true), await run(false));
});

test('a pointer gesture stays bound to its original item across slot compaction, with synchronous duplicate protection',()=>{
 const h=harness(),s=reviewSnapshot('Item Battle');
 const first=s.own!.inventory[0]!.id;
 s.own!.inventory[0]!.kind='blackout';s.own!.inventory[1]!.kind='blackout';
 h.render({snapshot:s});assert.equal(h.activate(0,first),true);
 assert.equal(h.activate(0,first),false);
 const next=structuredClone(s);next.own!.inventory.shift();next.match!.revision++;
 h.render({snapshot:next});assert.equal(h.activate(0,first),false);
 assert.deepEqual(h.calls,[first]);assert.equal(next.own!.inventory.length,1);
 assert.equal(h.activate(2),false);
 h.unmount();
});
test('failed commands release the local item latch after busy clears so an unconsumed instance can be retried',()=>{
 const h=harness();assert.equal(h.activate(0),true);h.render({busy:true});h.render({busy:false});
 assert.equal(h.activate(0),true);assert.equal(h.calls[0],h.calls[1]);h.unmount();
});
