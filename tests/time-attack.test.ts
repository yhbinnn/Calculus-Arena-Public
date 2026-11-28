import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B, C, OUT, sessionId } from "./helpers/battle-db";
import {
  parseQuestionBank,
  type QuestionBank,
} from "../src/features/time-attack/bank-schema";
import { questionHolds } from "../src/features/time-attack/bank-review";
import { pickWeightedItem, itemTypes } from "../src/features/time-attack/rules";
import { validateTimeCommand } from "../src/features/time-attack/request";
import type { TimeSnapshot } from "../src/features/time-attack/types";
let bank: QuestionBank;
const db = new PGlite();
before(async () => {
  await setupBattleDb(db);
  const sample = await db.query(`select id,unit,topic,difficulty,target_seconds,
    question,choices,correct_answer,explanation from private.arena_time_questions order by id`);
  bank = parseQuestionBank({ version: "synthetic", questions: sample.rows });
  await db.exec(
    `create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select coalesce(nullif(current_setting('fixture.ta_now',true),'' )::timestamptz,clock_timestamp())$$`,
  );
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await clock("2095-01-10T00:00:00Z");
});
afterEach(() => db.exec("rollback"));
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (
    await db.query<{
      value: T;
    }>(sql, args)
  ).rows[0]!.value;
const clock = (stamp: string) =>
  db.query("select set_config('fixture.ta_now',$1,true)", [stamp]);
async function advance(seconds = 1) {
  await db.query(
    "select set_config('fixture.ta_now',(private.arena_time_now()+$1*interval '1 second')::text,true)",
    [seconds],
  );
}
const call = (u: string, action: string, payload: object = {}) =>
  scalar<TimeSnapshot>("select arena_time_request($1,$2,$3::jsonb) as value", [
    u,
    action,
    JSON.stringify(payload),
  ]);
async function rejected(fn: () => Promise<unknown>, pattern: RegExp) {
  await db.exec("savepoint rejected");
  try {
    await assert.rejects(fn(), pattern);
  } finally {
    await db.exec("rollback to rejected;release rejected");
  }
}
async function active(mode = "items", duration = 180) {
  let s = await call(A, "matchmake", { mode, duration_seconds: duration });
  await call(B, "matchmake", { mode, duration_seconds: duration });
  await call(A, "ready", { match_id: s.match!.id });
  s = await call(B, "ready", { match_id: s.match!.id });
  assert.equal(s.match!.status, "countdown");
  await advance(3);
  s = await call(A, "restore");
  await call(B, "restore");
  return s;
}
async function answer(s: TimeSnapshot, user = A, right = true) {
  s = await call(user, "restore");
  const gate = s.own?.answer_available_at;
  if (gate && Date.parse(gate) > Date.parse(s.server_now)) {
    await clock(gate);
    s = await call(user, "restore");
  }
  const q = s.question!;
  await advance();
  const row = (
    await db.query<{
      choice_ids: Record<string, string>;
      correct_answer: string;
    }>(
      "select i.choice_ids,b.correct_answer from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1",
      [q.instance_id],
    )
  ).rows[0]!;
  const key = right
    ? row.correct_answer
    : Object.keys(row.choice_ids).find((k) => k !== row.correct_answer)!;
  return call(user, "answer", {
    match_id: s.match!.id,
    instance_id: q.instance_id,
    choice_id: row.choice_ids[key],
  });
}
async function item(s: TimeSnapshot, kind: string, user = A) {
  return scalar<string>(
    "insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,$3,private.arena_time_now()) returning id as value",
    [s.match!.id, user, kind],
  );
}
const use = (s: TimeSnapshot, id: string, user = A) =>
  call(user, "item", { match_id: s.match!.id, item_id: id });
async function finishTime(s: TimeSnapshot) {
  const end = s.match!.ends_at!;
  await clock(end);
  await db.query(
    "update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",
    [s.match!.id],
  );
  return call(A, "restore");
}
test("synthetic 75-question bank has valid stable keys, four unique choices, unit/topic/difficulty and Unicode", () => {
  assert.equal(bank.questions.length, 75);
  assert.equal(new Set(bank.questions.map((q) => q.id)).size, 75);
  assert.deepEqual([...new Set(bank.questions.map((q) => q.unit))], [1, 2, 3]);
  for (const q of bank.questions) {
    assert.equal(Object.keys(q.choices).length, 4);
    assert.ok(q.correct_answer in q.choices);
  }
  assert.ok(bank.questions.some((q) => q.question.includes("→")));
  assert.ok(bank.questions.some((q) => q.question.includes("′")));
});
test("schema rejects malformed answers, duplicate IDs, missing choices, duplicates and bad timing", () => {
  for (const mutate of [
    (b: QuestionBank) => Reflect.set(b.questions[0]!, "correct_answer", "E"),
    (b: QuestionBank) => Reflect.deleteProperty(b.questions[0]!.choices, "D"),
    (b: QuestionBank) => Reflect.set(b.questions[0]!.choices, "E", "extra"),
    (b: QuestionBank) =>
      (b.questions[0]!.choices.A = b.questions[0]!.choices.B),
    (b: QuestionBank) => (b.questions[1]!.id = b.questions[0]!.id),
    (b: QuestionBank) => (b.questions[0]!.target_seconds = 0),
  ]) {
    const b = structuredClone(bank);
    mutate(b);
    assert.throws(() => parseQuestionBank(b));
  }
  const future = structuredClone(bank);
  future.questions[0]!.unit = 4;
  assert.equal(parseQuestionBank(future).questions[0]!.unit, 4);
});
test("a held synthetic question remains ineligible without modifying its answer", async () => {
  assert.ok(questionHolds["SYNTH-U3-008"]);
  assert.equal(
    bank.questions.find((q) => q.id === "SYNTH-U3-008")!.correct_answer,
    "B",
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.arena_time_questions",
    ),
    75,
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.arena_time_questions where review_hold is null",
    ),
    74,
  );
});
test("weighted item boundaries use five obtainable types and proportional redistribution", () => {
  assert.deepEqual(
    [0, 0.2, 0.4, 0.7, 0.9].map((n) => pickWeightedItem(n)),
    ["blackout", "shuffle", "shield", "double_points", "fifty_fifty"],
  );
  const counts = Object.fromEntries(itemTypes.map((k) => [k, 0]));
  for (let i = 0; i < 10000; i++)
    counts[pickWeightedItem((i + 0.5) / 10000)]!++;
  for (const kind of itemTypes) {
    const expected = kind === "shield" ? 5 / 17 : 3 / 17;
    assert.ok(Math.abs(counts[kind]! / 10000 - expected) < 0.0001);
  }
  assert.throws(() => pickWeightedItem(1));
});
test("HTTP rejects forged scores, correctness, identity, inventory, clocks and arbitrary item kinds", () => {
  for (const extra of [
    "score",
    "correct",
    "user_id",
    "inventory",
    "timestamp",
    "kind",
  ])
    assert.throws(() =>
      validateTimeCommand({
        action: "matchmake",
        mode: "items",
        duration_seconds: 180,
        [extra]: 100,
      }),
    );
  assert.throws(() =>
    validateTimeCommand({
      action: "matchmake",
      mode: "items",
      duration_seconds: 60,
    }),
  );
  assert.throws(() =>
    validateTimeCommand({ action: "item", match_id: A, item_id: "blackout" }),
  );
  assert.deepEqual(validateTimeCommand({ action: "ready", match_id: A }), {
    action: "ready",
    match_id: A,
  });
});
test("matchmaking is idempotent and pairs only equal mode and duration", async () => {
  const a = await call(A, "matchmake", {
    mode: "normal",
    duration_seconds: 180,
  });
  assert.equal(
    (await call(A, "matchmake", { mode: "items", duration_seconds: 300 }))
      .match!.id,
    a.match!.id,
  );
  const b = await call(B, "matchmake", {
    mode: "normal",
    duration_seconds: 300,
  });
  assert.notEqual(b.match!.id, a.match!.id);
  const c = await call(C, "matchmake", {
    mode: "normal",
    duration_seconds: 180,
  });
  assert.equal(c.match!.id, a.match!.id);
  assert.equal(c.match!.status, "ready");
  assert.equal(c.players.length, 2);
  assert.equal(
    await scalar(
      "select count(*)::integer as value from arena_time_players where user_id=$1 and is_current",
      [A],
    ),
    1,
  );
});
test("both ready create one synchronized three-second countdown and exact five-minute deadline", async () => {
  const s = await call(A, "matchmake", {
    mode: "items",
    duration_seconds: 300,
  });
  await call(B, "matchmake", { mode: "items", duration_seconds: 300 });
  const a = await call(A, "ready", { match_id: s.match!.id });
  assert.equal(a.match!.started_at, null);
  const b = await call(B, "ready", { match_id: s.match!.id });
  assert.equal(
    Date.parse(b.match!.started_at!) - Date.parse(b.server_now),
    3000,
  );
  assert.equal(
    Date.parse(b.match!.ends_at!) - Date.parse(b.match!.started_at!),
    300000,
  );
  const again = await call(A, "ready", { match_id: s.match!.id });
  assert.equal(again.match!.started_at, b.match!.started_at);
  assert.equal(b.question, null);
});
test("shared balanced private deck has no duplicates before pool exhaustion and no answer key in projections", async () => {
  const s = await active();
  const b = await call(B, "restore");
  assert.equal(s.question!.id, b.question!.id);
  const ids = await scalar<string[]>(
    "select question_ids as value from private.arena_time_decks where match_id=$1",
    [s.match!.id],
  );
  assert.equal(ids.length, 74);
  assert.equal(new Set(ids).size, 74);
  assert.ok(!ids.includes("SYNTH-U3-008"));
  const text = JSON.stringify(s);
  for (const token of [
    "correct_answer",
    "choice_ids",
    "question_ids",
    "review_hold",
    "submitted_choice",
    "was_correct",
  ])
    assert.ok(!text.includes(token), token);
  assert.equal(s.question!.choices.length, 4);
  assert.ok(
    s.question!.choices.every((c) => !["A", "B", "C", "D"].includes(c.id)),
  );
});
test("question stream exceeds five questions; correctness gives exactly 100, wrong gives zero", async () => {
  let s = await active("normal");
  const ids = new Set<string>();
  for (let n = 0; n < 12; n++) {
    ids.add(s.question!.id);
    s = await answer(s, A, n % 2 === 0);
    await call(B, "restore");
  }
  assert.equal(ids.size, 12);
  const me = s.players.find((p) => p.user_id === A)!;
  assert.equal(me.score, 600);
  assert.equal(me.correct, 6);
  assert.equal(me.attempted, 12);
  assert.equal(s.question!.number, 13);
  assert.equal(s.own!.charge, 0);
  assert.deepEqual(s.own!.inventory, []);
});
test("duplicate answer cannot earn score, item charge or another question", async () => {
  const before = await active();
  const q = before.question!;
  const choices = await scalar<Record<string, string>>(
    "select choice_ids as value from private.arena_time_instances where id=$1",
    [q.instance_id],
  );
  const s = await answer(before);
  await rejected(
    () =>
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: q.instance_id,
        choice_id: Object.values(choices)[0],
      }),
    /locked/,
  );
  const after = await call(A, "restore");
  assert.equal(after.players[0]!.score, 100);
  assert.equal(after.own!.charge, 40);
  assert.equal(after.question!.instance_id, s.question!.instance_id);
});
test("server minimum interval and other player question IDs are rejected", async () => {
  const s = await active();
  await rejected(
    () =>
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: s.question!.instance_id,
        choice_id: s.question!.choices[0]!.id,
      }),
    /just opened/,
  );
  const b = await call(B, "restore");
  await advance();
  await rejected(
    () =>
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: b.question!.instance_id,
        choice_id: b.question!.choices[0]!.id,
      }),
    /access denied/,
  );
});
test("100 charge awards an item with overflow; full inventory caps bank at 200 and redeems freed slots", async () => {
  let s = await active();
  for (let n = 0; n < 3; n++) s = await answer(s);
  assert.equal(s.own!.inventory.length, 1);
  assert.equal(s.own!.charge, 20);
  for (let n = 0; n < 10; n++) s = await answer(s);
  assert.equal(s.own!.inventory.length, 2);
  assert.equal(s.own!.charge, 200);
  await db.query(
    "update private.arena_time_items set kind='shield' where id=$1",
    [s.own!.inventory[0]!.id],
  );
  s = await use(s, s.own!.inventory[0]!.id);
  assert.equal(s.own!.inventory.length, 2);
  assert.equal(s.own!.charge, 100);
  assert.equal(s.own!.shield, true);
});
test("blackout lasts three seconds, preserves choices, then enforces eight-second immunity", async () => {
  let s = await active();
  const b = await call(B, "restore");
  const id = await item(s, "blackout");
  await use(s, id);
  let hit = await call(B, "restore");
  assert.equal(hit.own!.effect!.kind, "blackout");
  assert.equal(
    Date.parse(hit.own!.effect!.until) - Date.parse(hit.server_now),
    3000,
  );
  assert.deepEqual(hit.question!.choices, b.question!.choices);
  await advance(3);
  hit = await call(B, "restore");
  assert.equal(hit.own!.effect, null);
  assert.equal(
    Date.parse(hit.own!.protected_until!) - Date.parse(hit.server_now),
    8000,
  );
  const second = await item(s, "shuffle");
  await rejected(() => use(s, second), /protected/);
  assert.equal(
    await scalar(
      "select consumed_at as value from private.arena_time_items where id=$1",
      [second],
    ),
    null,
  );
  await advance(8);
  s = await use(s, second);
  assert.equal(s.players[0]!.items_used, 2);
});
test("shield blocks one offensive item for both players and blocked attacks still grant protection", async () => {
  const s = await active();
  await use(s, await item(s, "shield", B), B);
  await use(s, await item(s, "blackout"));
  const b = await call(B, "restore");
  assert.equal(b.own!.shield, false);
  assert.equal(b.own!.effect, null);
  assert.ok(
    b.events!.some((e) => e.kind === "shield_blocked" && e.target === B),
  );
  const extra = await item(s, "shuffle");
  await rejected(() => use(s, extra), /protected/);
});
test("only one shield can be active and duplicate item IDs cannot be reactivated", async () => {
  const s = await active();
  const id = await item(s, "shield");
  await use(s, id);
  await rejected(() => use(s, id), /consumed/);
  const extra = await item(s, "shield");
  await rejected(() => use(s, extra), /one shield/);
  assert.equal(
    await scalar(
      "select consumed_at as value from private.arena_time_items where id=$1",
      [extra],
    ),
    null,
  );
});
test("shuffle changes order while every opaque choice identity and answer mapping stays stable", async () => {
  const s = await active();
  const before = await call(B, "restore");
  const mapping = await scalar(
    "select choice_ids as value from private.arena_time_instances where id=$1",
    [before.question!.instance_id],
  );
  await use(s, await item(s, "shuffle"));
  const after = await call(B, "restore");
  assert.equal(after.question!.instance_id, before.question!.instance_id);
  assert.notDeepEqual(after.question!.choices, before.question!.choices);
  assert.deepEqual(
    [...after.question!.choices].sort((a, b) => a.id.localeCompare(b.id)),
    [...before.question!.choices].sort((a, b) => a.id.localeCompare(b.id)),
  );
  assert.deepEqual(
    await scalar(
      "select choice_ids as value from private.arena_time_instances where id=$1",
      [before.question!.instance_id],
    ),
    mapping,
  );
});
test("50/50 keeps exactly two choices including correct; eliminated choices cannot be submitted", async () => {
  let s = await active();
  s = await use(s, await item(s, "fifty_fifty"));
  assert.equal(s.question!.choices.length, 2);
  const row = (
    await db.query<{
      choice_ids: Record<string, string>;
      correct_answer: string;
      eliminated: string[];
    }>(
      "select i.choice_ids,b.correct_answer,i.eliminated from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1",
      [s.question!.instance_id],
    )
  ).rows[0]!;
  assert.ok(
    s.question!.choices.some(
      (c) => c.id === row.choice_ids[row.correct_answer],
    ),
  );
  assert.equal(row.eliminated.length, 2);
  await advance();
  await rejected(
    () =>
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: s.question!.instance_id,
        choice_id: row.choice_ids[row.eliminated[0]!]!,
      }),
    /unavailable/,
  );
  assert.equal(s.players[0]!.score, 0);
});
test("Hint cannot be generated, inserted into inventory or projected", async () => {
  const s = await active();
  await rejected(() => item(s, "hint"), /check constraint/);
  assert.ok(!("hint" in s.question!));
  assert.ok(!("hint_available" in s.question!));
  assert.deepEqual(itemTypes, [
    "blackout",
    "shuffle",
    "shield",
    "double_points",
    "fifty_fifty",
  ]);
});
test("Normal mode cannot activate any item or gain item charge", async () => {
  let s = await active("normal");
  for (let n = 0; n < 4; n++) s = await answer(s);
  assert.equal(s.own!.charge, 0);
  assert.equal(s.own!.inventory.length, 0);
  await rejected(
    () => use(s, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    /Item Battle/,
  );
});
test("deadline finalizes equal scores as draw, clears effects and awards XP once without career/season changes", async () => {
  let s = await active();
  for (let n = 0; n < 5; n++) {
    s = await answer(s, A);
    await answer(s, B);
  }
  await use(s, await item(s, "shield"));
  const stats = await db.query<{
    id: string;
    rating: number;
    wins: number;
    losses: number;
    total_xp: number;
  }>("select id,rating,wins,losses,total_xp from profiles order by id");
  s = await finishTime(s);
  assert.equal(s.match!.status, "completed");
  assert.equal(s.match!.result!.winner, null);
  assert.ok(
    s.match!.result!.players.every(
      (p) => p.score === 500 && p.xp_earned === 75,
    ),
  );
  assert.equal(s.own!.shield, false);
  assert.equal(s.own!.effect, null);
  assert.equal(s.own!.inventory.length, 0);
  await db.query("select private.arena_time_finish($1,'time_limit')", [
    s.match!.id,
  ]);
  const after = await db.query<{
    id: string;
    rating: number;
    wins: number;
    losses: number;
    total_xp: number;
  }>("select id,rating,wins,losses,total_xp from profiles order by id");
  for (const p of after.rows) {
    const old = stats.rows.find((x) => x.id === p.id)!;
    assert.equal(p.rating, old.rating);
    assert.equal(p.wins, old.wins);
    assert.equal(p.losses, old.losses);
    assert.equal(
      p.total_xp,
      Number(old.total_xp) + ([A, B].includes(p.id) ? 75 : 0),
    );
  }
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.ranked_results",
    ),
    0,
  );
});
test("higher score wins without speed tiebreak, and late commands cannot score or consume items", async () => {
  let s = await active();
  s = await answer(s, A);
  await answer(s, B, false);
  const id = await item(s, "shield");
  s = await finishTime(s);
  assert.equal(s.match!.result!.winner, A);
  assert.equal(s.match!.result!.players[0]!.xp_earned, 0);
  const late = await use(s, id);
  assert.equal(late.rejection, "Match has ended");
  assert.equal(late.players[0]!.score, 100);
  assert.equal(
    await scalar(
      "select consumed_at as value from private.arena_time_items where id=$1",
      [id],
    ),
    null,
  );
});
test("refresh/reconnect restores exact current question, choices, inventory and effect state", async () => {
  await answer(await active());
  const first = await call(A, "restore"),
    again = await call(A, "restore");
  assert.deepEqual(again.question, first.question);
  assert.deepEqual(again.own, first.own);
  assert.equal(again.match!.revision, first.match!.revision);
});
test("explicit leave forfeits, disconnect grace resolves absent opponent and both absent cancels", async () => {
  let s = await active();
  s = await call(A, "leave", { match_id: s.match!.id });
  assert.equal(s.match!.result!.winner, B);
  assert.ok(s.match!.result!.players.every((p) => p.xp_earned === 0));
  s = await active();
  await advance(30);
  await call(B, "restore");
  await advance(16);
  s = await call(B, "restore");
  assert.equal(s.match!.result!.reason, "disconnect");
  assert.equal(s.match!.result!.winner, B);
  s = await active();
  await advance(46);
  s = await call(A, "restore");
  assert.equal(s.match!.status, "cancelled");
  assert.equal(s.match!.result!.reason, "both_disconnected");
});
test("stale waiting room is retired and leaves no permanent current membership", async () => {
  const s = await call(A, "matchmake", {
    mode: "items",
    duration_seconds: 180,
  });
  await advance(121);
  const next = await call(A, "matchmake", {
    mode: "items",
    duration_seconds: 180,
  });
  assert.notEqual(next.match!.id, s.match!.id);
  assert.equal(
    await scalar("select status as value from arena_time_matches where id=$1", [
      s.match!.id,
    ]),
    "cancelled",
  );
});
test("classic/casual claim guards prevent overlapping sessions in either direction", async () => {
  const s = await active();
  await rejected(
    () => db.query("select battle_matchmake($1)", [A]),
    /Time Attack/,
  );
  await call(A, "leave", { match_id: s.match!.id });
  await db.query("select battle_matchmake($1)", [A]);
  await rejected(
    () => call(A, "matchmake", { mode: "normal", duration_seconds: 180 }),
    /ranked Battle/,
  );
});
test("new matches never inherit previous items or active effects", async () => {
  let s = await active();
  await use(s, await item(s, "shield"));
  await call(A, "leave", { match_id: s.match!.id });
  s = await active();
  assert.equal(s.own!.shield, false);
  assert.equal(s.own!.effect, null);
  assert.equal(s.own!.protected_until, null);
  assert.deepEqual(s.own!.inventory, []);
  assert.equal(s.own!.charge, 0);
});
test("school identity, membership and browser-role execution remain fail closed", async () => {
  const s = await active();
  await rejected(() => call(OUT, "restore"), /School/);
  await rejected(
    () => call(C, "restore", { match_id: s.match!.id }),
    /access denied/,
  );
  for (const role of ["anon", "authenticated"]) {
    assert.equal(
      await scalar(
        "select has_function_privilege($1,'public.arena_time_request(uuid,text,jsonb)','execute') as value",
        [role],
      ),
      false,
    );
    for (const table of [
      "arena_time_questions",
      "arena_time_instances",
      "arena_time_items",
      "arena_time_state",
      "arena_time_events",
      "arena_time_decks",
      "arena_time_config",
    ])
      assert.equal(
        await scalar(
          "select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') as value",
          [role, `private.${table}`],
        ),
        false,
      );
  }
  assert.equal(
    await scalar(
      "select has_table_privilege('authenticated','public.arena_time_players','UPDATE') as value",
    ),
    false,
  );
});
test("RLS restricts realtime summaries to live participants and all new tables have RLS", async () => {
  await active();
  await db.exec("savepoint actor;set local role authenticated");
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: C,
      session_id: sessionId(C),
      amr: [{ method: "oauth" }],
    }),
  ]);
  assert.equal(
    await scalar("select count(*)::integer as value from arena_time_matches"),
    0,
  );
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: A,
      session_id: sessionId(A),
      amr: [{ method: "oauth" }],
    }),
  ]);
  assert.equal(
    await scalar("select count(*)::integer as value from arena_time_matches"),
    1,
  );
  assert.equal(
    await scalar("select count(*)::integer as value from arena_time_players"),
    2,
  );
  await db.exec("rollback to actor;release actor");
  assert.equal(
    await scalar(
      "select count(*)::integer as value from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relname like 'arena_time_%' and c.relkind='r' and not c.relrowsecurity",
    ),
    0,
  );
});
test("incorrect answers earn ten charge, zero score, and server-owned weights control awards", async () => {
  await db.query(
    'update private.arena_time_config set rules=jsonb_set(rules,\'{weights}\',\'{"blackout":0,"shuffle":0,"shield":100,"reflect":0,"fifty_fifty":0}\'::jsonb)',
  );
  let s = await active();
  s = await answer(s, A, false);
  assert.equal(s.own!.charge, 10);
  assert.equal(s.players[0]!.score, 0);
  for (let n = 0; n < 9; n++) s = await answer(s, A, false);
  assert.equal(s.own!.charge, 0);
  assert.equal(s.own!.inventory.length, 1);
  assert.equal(s.own!.inventory[0]!.kind, "shield");
});
test("actual PostgreSQL random item sampling follows the configured distribution", async () => {
  await db.exec("select setseed(0.314159)");
  const rows = (
    await db.query<{
      kind: string;
      count: number;
    }>(
      `select kind,count(*)::integer as count from (select private.arena_time_pick((select rules from private.arena_time_config)) as kind from generate_series(1,10000))x group by kind`,
    )
  ).rows;
  assert.equal(rows.length, 5);
  const expected: Record<string, number> = {
    blackout: 0.2,
    shuffle: 0.2,
    shield: 0.25,
    reflect: 0.2,
    fifty_fifty: 0.15,
  };
  for (const row of rows)
    assert.ok(
      Math.abs(row.count / 10000 - expected[row.kind]!) < 0.04,
      `${row.kind}: ${row.count}`,
    );
});
test("XP failure rolls back finalization atomically and a retry cannot duplicate awards", async () => {
  let s = await active("normal");
  for (let n = 0; n < 5; n++) s = await answer(s);
  await clock(s.match!.ends_at!);
  await db.query(
    "update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",
    [s.match!.id],
  );
  await db.exec(`create function private.fixture_xp_fault() returns trigger language plpgsql as $$begin raise exception 'Injected XP failure';end;$$;
        create trigger fixture_xp_fault before update of total_xp on profiles for each row execute function private.fixture_xp_fault()`);
  await rejected(() => call(A, "restore"), /Injected XP failure/);
  assert.equal(
    await scalar(
      "select finalized_at as value from arena_time_matches where id=$1",
      [s.match!.id],
    ),
    null,
  );
  assert.equal(
    await scalar("select total_xp as value from profiles where id=$1", [A]),
    0,
  );
  await db.exec("drop trigger fixture_xp_fault on profiles");
  s = await call(A, "restore");
  assert.equal(s.match!.result!.players[0]!.xp_earned, 100);
  await call(A, "restore");
  assert.equal(
    await scalar("select total_xp as value from profiles where id=$1", [A]),
    100,
  );
});

test("Reflect returns Blackout once, keeps defender Shield, never bounces and preserves deadlines", async () => {
  const s = await active();
  const end = s.match!.ends_at;
  await use(s, await item(s, "shield", B), B);
  await use(s, await item(s, "reflect", B), B);
  await use(s, await item(s, "reflect", A), A);
  const attack = await item(s, "blackout", A);
  await use(s, attack, A);
  const a = await call(A, "restore"),
    b = await call(B, "restore");
  assert.equal(b.own!.reflect, false);
  assert.equal(b.own!.shield, true);
  assert.equal(b.own!.effect, null);
  assert.equal(a.own!.reflect, true);
  assert.equal(a.own!.effect?.kind, "blackout");
  assert.equal(a.match!.ends_at, end);
  const reflected = b.events!.find((e) => e.kind === "attack_reflected")!;
  assert.equal(reflected.actor, B);
  assert.equal(reflected.target, A);
  assert.equal(reflected.item_kind, "blackout");
  await rejected(() => use(s, attack, A), /consumed/);
  assert.equal(a.players.find((p) => p.user_id === A)!.items_used, 2);
});
test("Reflect cannot stack and unconsumed duplicate remains available", async () => {
  const s = await active();
  const first = await item(s, "reflect");
  await use(s, first);
  const extra = await item(s, "reflect");
  await rejected(() => use(s, extra), /one reflect/);
  assert.equal(
    await scalar(
      "select consumed_at as value from private.arena_time_items where id=$1",
      [extra],
    ),
    null,
  );
});
test("reflected Shuffle respects attacker Shield and immunity without consuming a second Reflect", async () => {
  const s = await active();
  await use(s, await item(s, "shield", A));
  await use(s, await item(s, "reflect", B), B);
  const q = (await call(A, "restore")).question!;
  await use(s, await item(s, "shuffle", A));
  let a = await call(A, "restore");
  assert.equal(a.own!.shield, false);
  assert.equal(a.own!.effect, null);
  assert.deepEqual(a.question!.choices, q.choices);
  assert.ok(
    a.events!.some((e) => e.kind === "shield_blocked" && e.target === A),
  );
  await advance(8);
  await use(s, await item(s, "reflect", B), B);
  await db.query(
    "update private.arena_time_state set protected_until=private.arena_time_now()+interval '8 seconds' where match_id=$1 and user_id=$2",
    [s.match!.id, A],
  );
  await use(s, await item(s, "shuffle", A));
  a = await call(A, "restore");
  assert.equal(a.own!.effect, null);
  assert.ok(
    a.events!.some((e) => e.kind === "attack_absorbed" && e.target === A),
  );
  assert.equal((await call(B, "restore")).own!.reflect, false);
});
test("unprotected reflected Shuffle reorders original attacker choices and retains opaque identity", async () => {
  const s = await active();
  const before = (await call(A, "restore")).question!;
  await use(s, await item(s, "reflect", B), B);
  await use(s, await item(s, "shuffle", A));
  const after = (await call(A, "restore")).question!;
  assert.notDeepEqual(after.choices, before.choices);
  assert.deepEqual(
    after.choices.map((x) => x.id).sort(),
    before.choices.map((x) => x.id).sort(),
  );
  assert.equal((await call(B, "restore")).own!.effect, null);
});
test("Blackout rejects forged answer submission until exactly 3 seconds, then keeps 8s immunity", async () => {
  const s = await active(),
    q = (await call(B, "restore")).question!;
  const deadline = s.match!.ends_at;
  await advance();
  await use(s, await item(s, "blackout"));
  const submit = () =>
    call(B, "answer", {
      match_id: s.match!.id,
      instance_id: q.instance_id,
      choice_id: q.choices[0]!.id,
    });
  await rejected(submit, /Blackout active/);
  await advance(2.999);
  await rejected(submit, /Blackout active/);
  const still = await call(B, "restore");
  assert.equal(still.question!.instance_id, q.instance_id);
  assert.equal(still.players.find((p) => p.user_id === B)!.attempted, 0);
  assert.equal(still.match!.ends_at, deadline);
  await advance(0.001);
  const answered = await submit();
  assert.equal(answered.players.find((p) => p.user_id === B)!.attempted, 1);
  assert.equal(answered.own!.effect, null);
  const second = await item(s, "blackout");
  await rejected(() => use(s, second), /protected/);
});
test("acquisition and use events identify own item, notify opponent without inventory/key disclosure and do not repeat", async () => {
  let s = await active();
  for (let i = 0; i < 3; i++) s = await answer(s);
  const acquired = s.events!.find((e) => e.kind === "item_acquired")!;
  assert.equal(acquired.item_id, s.own!.inventory[0]!.id);
  assert.equal(acquired.item_kind, s.own!.inventory[0]!.kind);
  const peer = await call(B, "restore"),
    event = peer.events!.find((e) => e.id === acquired.id)!;
  assert.equal(event.actor, A);
  assert.equal(event.item_kind, null);
  assert.equal(event.item_id, null);
  assert.deepEqual((await call(A, "restore")).events, s.events);
  await db.query(
    "update private.arena_time_items set kind='reflect' where id=$1",
    [acquired.item_id],
  );
  s = await use(s, acquired.item_id!);
  assert.ok(
    s.events!.some((e) => e.kind === "item_used" && e.item_kind === "reflect"),
  );
  assert.equal(s.events!.filter((e) => e.kind === "item_acquired").length, 1);
});
test("streak is visual only, resets on wrong answers, finalization clears Reflect", async () => {
  let s = await active();
  for (let i = 0; i < 5; i++) s = await answer(s);
  assert.equal(s.own!.streak, 5);
  assert.equal(s.players[0]!.score, 500);
  s = await answer(s, A, false);
  assert.equal(s.own!.streak, 0);
  await use(s, await item(s, "reflect"));
  s = await finishTime(s);
  assert.equal(s.own!.reflect, false);
});

for (const mode of ["normal", "items"]) {
  test(`${mode}: wrong answer is zero points; the 2500ms gate survives restore, rejects duplicates and does not pause the peer`, async () => {
    let s = await active(mode);
    s = await answer(s, A, false);
    const gate = s.own!.answer_available_at!;
    assert.equal(Date.parse(gate) - Date.parse(s.feedback!.at), 2500);
    assert.equal(s.players.find((p) => p.user_id === A)!.score, 0);
    const next = s.question!;
    assert.equal((await call(A, "restore")).own!.answer_available_at, gate);
    const correct = await scalar<string>(
      `select i.choice_ids->>b.correct_answer as value from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1`,
      [next.instance_id],
    );
    const submit = () =>
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: next.instance_id,
        choice_id: correct,
      });
    await rejected(submit, /penalty active/);
    const peer = await answer(s, B, true);
    assert.equal(peer.players.find((p) => p.user_id === B)!.score, 100);
    assert.equal((await call(A, "restore")).own!.answer_available_at, gate);
    await clock(new Date(Date.parse(gate) - 1).toISOString());
    await rejected(submit, /penalty active/);
    await clock(gate);
    s = await submit();
    assert.equal(s.players.find((p) => p.user_id === A)!.score, 100);
    assert.equal(s.own!.answer_available_at, null);
    await rejected(submit, /already locked/);
    assert.equal(
      (await call(A, "restore")).players.find((p) => p.user_id === A)!
        .attempted,
      2,
    );
  });
}
test("items remain usable during an answer penalty and cannot clear or extend it", async () => {
  let s = await answer(await active(), A, false);
  const gate = s.own!.answer_available_at;
  const shield = await item(s, "shield");
  s = await use(s, shield);
  assert.equal(s.own!.shield, true);
  assert.equal(s.own!.answer_available_at, gate);
  const fifty = await item(s, "fifty_fifty");
  s = await use(s, fifty);
  assert.equal(s.question!.choices.length, 2);
  assert.equal(s.own!.answer_available_at, gate);
  await rejected(() => use(s, fifty), /already consumed/);
});
test("a penalty never extends the match deadline or duplicates time-limit finalization", async () => {
  let s = await active("normal");
  await clock(new Date(Date.parse(s.match!.ends_at!) - 1000).toISOString());
  await db.query(
    "update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",
    [s.match!.id],
  );
  const q = s.question!;
  const wrong = await scalar<string>(
    `select i.choice_ids->>(select key from jsonb_each_text(i.choice_ids) where key<>b.correct_answer limit 1) as value from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1`,
    [q.instance_id],
  );
  s = await call(A, "answer", {
    match_id: s.match!.id,
    instance_id: q.instance_id,
    choice_id: wrong,
  });
  assert.ok(
    Date.parse(s.own!.answer_available_at!) > Date.parse(s.match!.ends_at!),
  );
  s = await finishTime(s);
  assert.equal(s.match!.result!.reason, "time_limit");
  const result = s.match!.result;
  assert.deepEqual((await call(A, "restore")).match!.result, result);
});
test("ranked: own correctness is immediate, peer answers remain private and wrong-answer gates use the server clock", async () => {
  const { installRankedClock } = await import("./helpers/ranked-clock");
  await installRankedClock(db);
  const id = await scalar<string>("select battle_matchmake($1) as value", [A]);
  await scalar("select battle_matchmake($1) as value", [B]);
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [id],
  );
  const submit = (u: string, q: number, right: boolean) =>
    db.query("select battle_submit_answer($1,$2,$3,'B',$4)", [
      u,
      id,
      `battle-q${q}`,
      right,
    ]);
  type Ranked = {
    feedback: { id: string; correct: boolean; at: string } | null;
    answer_available_at: string | null;
  };
  const snap = (u: string) =>
    scalar<Ranked>("select battle_snapshot($1,$2) as value", [u, id]);
  await submit(A, 1, false);
  const own = await snap(A),
    gate = own.answer_available_at!;
  assert.equal(own.feedback!.correct, false);
  assert.equal((await snap(B)).feedback, null);
  assert.equal(Date.parse(gate) - Date.parse(own.feedback!.at), 2500);
  await rejected(() => submit(A, 2, true), /penalty active/);
  await submit(B, 1, true);
  assert.equal((await snap(B)).feedback!.correct, true);
  await db.query("select set_config('fixture.battle_now',$1,true)", [
    new Date(Date.parse(gate) - 1).toISOString(),
  ]);
  await rejected(() => submit(A, 2, true), /penalty active/);
  await db.query("select set_config('fixture.battle_now',$1,true)", [gate]);
  await submit(A, 2, true);
  assert.equal((await snap(A)).answer_available_at, null);
  await rejected(() => submit(A, 2, true), /already answered|out of order/);
  await submit(A, 3, true);
  // Equal timestamps must still identify the last accepted question correctly.
  await submit(A, 4, false);
  assert.equal((await snap(A)).feedback!.id, "battle-q4");
  assert.equal((await snap(A)).feedback!.correct, false);
  await rejected(() => submit(A, 5, true), /penalty active/);
});
