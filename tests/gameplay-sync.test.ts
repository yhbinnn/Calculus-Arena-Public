import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { useTimeSession } from "../src/features/time-attack/use-time-session";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import { reviewSnapshot } from "../src/dev/time-attack-preview/fixtures";

// Real session hook; deterministic React commit, clock, transport and socket
// adapters. This measures request scheduling, not hosted Realtime delivery time.
function harness() {
  type Effect = { deps: unknown[]; cleanup?: () => void };
  const slots: unknown[] = [],
    effects = new Map<number, Effect>();
  const scheduled: (() => void)[] = [],
    timers = new Map<
      number,
      { at: number; fn: () => void; interval?: number }
    >();
  const requests: { method: string; resolve: (r: Response) => void }[] = [];
  const eventHandlers: (() => void)[] = [];
  let cursor = 0,
    initial = true,
    time = 0,
    timerId = 0,
    channels = 0,
    removed = 0;
  let status: ((s: string) => void) | undefined;
  const same = (a: unknown[], b: unknown[]) =>
    a.length === b.length && a.every((v, n) => Object.is(v, b[n]));
  const react = {
    useState(v: unknown) {
      const i = cursor++;
      if (initial) slots[i] = v;
      return [
        slots[i],
        (next: unknown) => {
          slots[i] =
            typeof next === "function"
              ? (next as (v: unknown) => unknown)(slots[i])
              : next;
        },
      ];
    },
    useRef(v: unknown) {
      const i = cursor++;
      if (initial) slots[i] = { current: v };
      return slots[i];
    },
    useCallback(fn: unknown, deps: unknown[]) {
      const i = cursor++;
      const prior = slots[i] as { fn: unknown; deps: unknown[] } | undefined;
      if (!prior || !same(prior.deps, deps)) slots[i] = { fn, deps };
      return (slots[i] as { fn: unknown }).fn;
    },
    useEffect(fn: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      const prior = effects.get(i);
      if (!prior || !same(prior.deps, deps))
        scheduled.push(() => {
          prior?.cleanup?.();
          effects.set(i, { deps, cleanup: fn() || undefined });
        });
    },
  };
  const timer = (fn: () => void, ms = 0, interval?: number) => {
    const id = ++timerId;
    timers.set(id, { at: time + ms, fn, interval });
    return id;
  };
  const exports: { useTimeSession?: typeof useTimeSession } = {};
  const source = ts.transpileModule(
    readFileSync("src/features/time-attack/use-time-session.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  runInNewContext(source, {
    exports,
    require: (id: string) => {
      if (id === "react") return react;
      if (id === "@/lib/supabase/client")
        return {
          createClient: () => ({
            channel: () => {
              channels++;
              const channel = {
                on: (_event: unknown, _filter: unknown, fn: () => void) => {
                  eventHandlers.push(fn);
                  return channel;
                },
                subscribe: (fn: (s: string) => void) => {
                  status = fn;
                  return channel;
                },
              };
              return channel;
            },
            removeChannel: () => {
              removed++;
            },
          }),
        };
      throw new Error(id);
    },
    fetch: (_url: string, options: { method?: string }) =>
      new Promise<Response>((resolve) =>
        requests.push({ resolve, method: options.method ?? "GET" }),
      ),
    AbortSignal,
    performance: { now: () => time },
    setTimeout: (fn: () => void, ms: number) => timer(fn, ms),
    setInterval: (fn: () => void, ms: number) => timer(fn, ms, ms),
    clearTimeout: (id: number) => timers.delete(id),
    clearInterval: (id: number) => timers.delete(id),
    window: { addEventListener() {}, removeEventListener() {} },
    document: {
      visibilityState: "visible",
      addEventListener() {},
      removeEventListener() {},
    },
  });
  function render() {
    cursor = 0;
    const result = exports.useTimeSession!();
    while (scheduled.length) scheduled.shift()!();
    initial = false;
    return result;
  }
  function advance(ms: number) {
    const end = time + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, t] = due;
      time = t.at;
      if (t.interval) t.at += t.interval;
      else timers.delete(id);
      t.fn();
    }
    time = end;
  }
  async function respond(i: number, s: TimeSnapshot | {error:string}, status=200) {
    requests[i]!.resolve(Response.json(s,{status}));
    for (let n = 0; n < 8; n++) await Promise.resolve();
  }
  return {
    render,
    advance,
    respond,
    requests,
    emit: () => eventHandlers.forEach((fn) => fn()),
    status: (s: string) => status!(s),
    channels: () => channels,
    removed: () => removed,
    unmount: () => {
      effects.forEach((e) => e.cleanup?.());
    },
  };
}
async function connected() {
  const h = harness();
  h.render();
  h.advance(0);
  await h.respond(0, reviewSnapshot("Item Battle"));
  h.render();
  h.status("SUBSCRIBED");
  await h.respond(1, reviewSnapshot("Item Battle"));
  h.render();
  return h;
}
test("Realtime update bursts share one fetch; an event received during that fetch is not lost", async () => {
  const h = await connected();
  try {
    for (let n = 0; n < 20; n++) h.render();
    assert.equal(h.channels(), 1);
    h.emit();
    h.emit();
    h.emit();
    // The first event fetches synchronously, without the old 80ms debounce.
    assert.equal(h.requests.length, 3);
    h.emit();
    h.advance(80);
    assert.equal(h.requests.length, 3);
    await h.respond(2, reviewSnapshot("Item Battle"));
    h.advance(0);
    assert.equal(h.requests.length, 4);
    await h.respond(3, reviewSnapshot("Item Battle"));
    h.advance(80);
    assert.equal(h.requests.length, 4);
  } finally {
    h.unmount();
  }
  assert.equal(h.removed(), 1);
});
test("events during a command start a restore immediately and never duplicate the command", async () => {
  const h = await connected();
  try {
    const command = h.render().command({
      action: "answer",
      match_id: reviewSnapshot("Item Battle").match!.id,
      instance_id: "fixture",
      choice_id: "fixture",
    });
    h.emit();
    await h.respond(2, reviewSnapshot("Correct"));
    await command;
    assert.equal(h.requests.length, 4);
    assert.equal(h.requests.filter((r) => r.method === "POST").length, 1);
    await h.respond(3, reviewSnapshot("Correct"));
    h.advance(0);
    assert.equal(h.requests.length, 5, "The invalidation burst is drained even during a POST");
    await h.respond(4, reviewSnapshot("Correct"));
    h.advance(80);
    assert.equal(h.requests.length, 5);
  } finally {
    h.unmount();
  }
});
test("idle active sockets retain one-second safety restores, and completed matches stop polling", async () => {
  const h = await connected();
  try {
    h.advance(999);
    assert.equal(h.requests.length, 2);
    h.advance(1);
    assert.equal(h.requests.length, 3);
    await h.respond(2, reviewSnapshot("Item Battle"));
    h.status("CHANNEL_ERROR");
    h.advance(1000);
    assert.equal(h.requests.length, 4);
    await h.respond(3, reviewSnapshot("Victory"));
    h.render();
    h.advance(20000);
    assert.equal(h.requests.length, 4);
  } finally {
    h.unmount();
  }
});

test("completed results keep a live rematch invitation synchronized, then stop polling after expiry", async () => {
  const h = await connected();
  try {
    const result = reviewSnapshot("Victory");
    result.rematch = {
      source_match_id: result.match!.id,
      requester_id: "fixture-alpha",
      opponent_id: "fixture-omega",
      status: "requested",
      created_at: result.server_now,
      expires_at: new Date(Date.parse(result.server_now) + 60000).toISOString(),
      accepted_match_id: null,
    };
    h.emit();
    h.advance(80);
    await h.respond(2, result);
    h.render();
    h.advance(12000);
    assert.equal(h.requests.length, 4);
    result.rematch.status = "expired";
    result.match!.revision++;
    await h.respond(3, result);
    h.render();
    h.advance(20000);
    assert.equal(h.requests.length, 4);
  } finally {
    h.unmount();
  }
});

test('Blackout is accepted while an answer POST is still pending; its older response cannot roll back the attack',async()=>{
 const h=await connected();
 try {
  const old=reviewSnapshot('Item Battle');
  const post=h.render().command({action:'answer',match_id:old.match!.id,instance_id:old.question!.instance_id,choice_id:old.question!.choices[0]!.id});
  h.advance(600);h.emit();
  assert.equal(h.requests.length,4,'Attack snapshot starts without waiting for the POST');
  const transition=reviewSnapshot('Correct');
  transition.server_now=new Date(Date.parse(old.server_now)+500).toISOString();
  transition.match!.revision++;transition.question!.instance_id='next-question';
  const attacked=structuredClone(transition);
  attacked.server_now=new Date(Date.parse(old.server_now)+600).toISOString();
  attacked.match!.revision++;
  attacked.own!.blackout_until=new Date(Date.parse(old.server_now)+5500).toISOString();
  await h.respond(3,attacked);
  assert.equal(h.render().snapshot!.own!.blackout_until,attacked.own!.blackout_until);
  assert.equal(h.render().busy,true,'Effect arrived before the local command completed');
  await h.respond(2,transition);await post;
  h.advance(0);
  assert.equal(h.requests.length,5);await h.respond(4,attacked);
  assert.equal(h.render().snapshot!.own!.blackout_until,attacked.own!.blackout_until);
  assert.equal(h.render().snapshot!.question!.instance_id,'next-question');
  h.advance(4899);assert.ok(h.render().now<Date.parse(attacked.own!.blackout_until!));
  h.advance(1);assert.equal(h.render().now,Date.parse(attacked.own!.blackout_until!));
 } finally {h.unmount();}
});

for(const kind of ['blackout','shuffle'] as const)test(`${kind} reaches an idle opponent after a missed realtime message without any input or submitted answer`,async()=>{
 const h=await connected();
 try {
  const old=reviewSnapshot('Item Battle'),attacked=structuredClone(old);
  attacked.match!.revision++;
  attacked.server_now=new Date(Date.parse(old.server_now)+1000).toISOString();
  if(kind==='blackout')attacked.own!.blackout_until=new Date(Date.parse(old.server_now)+5500).toISOString();
  else attacked.question!.choices.reverse();
  h.advance(999);assert.equal(h.requests.length,2);
  h.advance(1);assert.equal(h.requests.length,3);
  await h.respond(2,attacked);const view=h.render();
  if(kind==='blackout')assert.ok(Date.parse(view.snapshot!.own!.blackout_until!)>view.now);
  else assert.notDeepEqual(view.snapshot!.question!.choices.map(c=>c.id),old.question!.choices.map(c=>c.id));
  assert.ok(h.requests.every(r=>r.method==='GET'),'Idle opponent sends no activation or answer command');
 } finally {h.unmount();}
});

for(const getFirst of [true,false])test(`superseded attack GET is not lost after a failed answer (${getFirst?'GET':'POST'} reply first)`,async()=>{
 const h=await connected();
 try {
  const attacked=reviewSnapshot('Blackout');attacked.match!.revision+=2;attacked.own!.blackout_until=attacked.own!.effect!.until;
  h.emit();assert.equal(h.requests.length,3);
  const command=h.render().command({action:'answer',match_id:attacked.match!.id,instance_id:attacked.question!.instance_id,choice_id:attacked.question!.choices[0]!.id});
  assert.equal(h.requests.length,4);
  if(getFirst)await h.respond(2,attacked);
  await h.respond(3,{error:'Blackout active'},409);await command;
  if(!getFirst){await h.respond(2,attacked);h.advance(0);}
  assert.equal(h.requests.length,5,'Superseded GET queues an immediate authoritative restore');
  await h.respond(4,attacked);
  assert.equal(h.render().snapshot!.own!.blackout_until,attacked.own!.blackout_until);
 } finally {h.unmount();}
});

test('automatic Shield expiry wakes at its server timestamp without an input event or another GET',async()=>{
 const h=await connected();
 try {
  const shield=reviewSnapshot('Shield');shield.match!.revision++;
  shield.own!.shield_until=new Date(Date.parse(shield.server_now)+19555).toISOString();
  h.emit();await h.respond(2,shield);h.render();h.advance(0);
  if(h.requests.length===4)await h.respond(3,shield);
  h.render();h.advance(19554);
  assert.ok(h.render().now<Date.parse(shield.own!.shield_until!));
  h.advance(1);assert.equal(h.render().now,Date.parse(shield.own!.shield_until!));
 } finally {h.unmount();}
});
