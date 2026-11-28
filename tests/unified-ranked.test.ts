import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B, C, OUT, sessionId } from "./helpers/battle-db";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import type { SeasonBoard } from "../src/features/seasons/types";
import { validateTimeCommand } from "../src/features/time-attack/request";
const db = new PGlite();
let oldMatch: string;
let permanent: unknown;
const migration = new URL(
  "../supabase/migrations/20261030130740_unified_ranked_battles.sql",
  import.meta.url,
);
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) =>
  db.query("select set_config('fixture.unified_now',$1,true)", [stamp]);
async function advance(seconds: number) {
  await db.query(
    "select set_config('fixture.unified_now',(private.arena_time_now()+$1*interval '1 second')::text,true)",
    [seconds],
  );
}
async function rejected(fn: () => Promise<unknown>, pattern: RegExp) {
  await db.exec("savepoint reject_call");
  try {
    await assert.rejects(fn(), pattern);
  } finally {
    await db.exec("rollback to reject_call; release reject_call");
  }
}
async function role<T>(
  roleName: "authenticated" | "service_role" | "anon",
  sql: string,
  args: unknown[] = [],
  user = A,
) {
  await db.exec("savepoint role_call");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: user,
        session_id: sessionId(user),
        amr: [{ method: "oauth" }],
      }),
    ]);
    await db.exec(`set local role ${roleName}`);
    const value = await scalar<T>(sql, args);
    await db.exec("reset role; release role_call");
    return value;
  } catch (e) {
    await db.exec("rollback to role_call; reset role; release role_call");
    throw e;
  }
}
const call = (u: string, action: string, payload: object = {}) =>
  role<TimeSnapshot>(
    "service_role",
    "select arena_time_request($1,$2,$3) as value",
    [u, action, JSON.stringify(payload)],
  );
const board = (user = A, season: string | null = null) =>
  role<SeasonBoard>(
    "authenticated",
    "select ranked_board($1) as value",
    [season],
    user,
  );
const cutover = () =>
  scalar<Record<string, unknown>>(
    "select private.activate_unified_ranked_test('2095-01-01','RESET CURRENT TEST SEASON TO ZERO') as value",
  );
async function activate(mode = "normal", duration = 180, a = A, b = B) {
  let s = await call(a, "matchmake", { mode, duration_seconds: duration });
  const peer = await call(b, "matchmake", { mode, duration_seconds: duration });
  assert.equal(s.match!.id, peer.match!.id);
  await call(a, "ready", { match_id: s.match!.id });
  s = await call(b, "ready", { match_id: s.match!.id });
  await advance(3);
  s = await call(a, "restore");
  await call(b, "restore");
  return s;
}
async function answer(user: string, right = true) {
  let s = await call(user, "restore");
  if (
    s.own?.answer_available_at &&
    Date.parse(s.own.answer_available_at) > Date.parse(s.server_now)
  ) {
    await clock(s.own.answer_available_at);
    s = await call(user, "restore");
  }
  const row = (
    await db.query<{
      choice_ids: Record<string, string>;
      correct_answer: string;
    }>(
      "select i.choice_ids,q.correct_answer from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id where i.id=$1",
      [s.question!.instance_id],
    )
  ).rows[0]!;
  const key = right
    ? row.correct_answer
    : Object.keys(row.choice_ids).find(
        (k) =>
          k !== row.correct_answer &&
          s.question!.choices.some((c) => c.id === row.choice_ids[k]),
      )!;
  await advance(1);
  return call(user, "answer", {
    match_id: s.match!.id,
    instance_id: s.question!.instance_id,
    choice_id: row.choice_ids[key],
  });
}
async function engaged(mode = "normal", a = A, b = B, win = true) {
  let s = await activate(mode, 180, a, b);
  for (let n = 0; n < 5; n++) {
    s = await answer(a);
    await answer(b, !win);
  }
  return s;
}
async function finish(s: TimeSnapshot) {
  await clock(s.match!.ends_at!);
  await db.query(
    "update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",
    [s.match!.id],
  );
  return call(A, "restore", { match_id: s.match!.id });
}
before(async () => {
  // Build a real pre-upgrade fixture, including completed history and an unfinished Classic room.
  await setupBattleDb(db);
  await db.exec(
    `create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select '2095-01-10T00:00:00Z'::timestamptz$$`,
  );
  oldMatch = await scalar<string>("select battle_matchmake($1) as value", [A]);
  await scalar("select battle_matchmake($1) as value", [B]);
  await db.query(
    "update battle_matches set status='active',started_at=clock_timestamp()-interval '20 seconds' where id=$1",
    [oldMatch],
  );
  // Simulate the legacy trusted finalizer result; no permanent data is overwritten by the upgrade.
  await db.query(
    "update battle_matches set status='completed',completed_at=clock_timestamp(),result_finalized=true,winner_user_id=$2,result='{}' where id=$1",
    [oldMatch, A],
  );
  await db.exec(
    "update battle_match_players set is_current=false; update profiles set total_xp=750; insert into user_achievements(user_id,achievement_id) select id,'first_blood' from profiles",
  );
  await scalar("select battle_matchmake($1) as value", [A]);
  permanent = await scalar(
    "select jsonb_build_object('profiles',(select jsonb_agg(to_jsonb(p) order by id) from profiles p),'achievements',(select jsonb_agg(to_jsonb(a) order by user_id) from user_achievements a),'answers',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from private.battle_answers a),'questions',(select jsonb_agg(to_jsonb(q) order by id) from private.arena_time_questions q)) as value",
  );
  await db.exec(await readFile(migration, "utf8"));
  await db.exec(
    await readFile(
      new URL(
        "../supabase/migrations/20261031020418_ranked_pair_daily_ten.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select current_setting('fixture.unified_now')::timestamptz$$;
  create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$;`);
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await clock("2095-01-10T00:00:00Z");
});
afterEach(() => db.exec("rollback"));

test("upgrade/reset snapshots only competitive state, preserves permanent records and legacy history, and cannot repeat", async () => {
  assert.equal((await board()).your_position!.rp, 1012);
  const result = await cutover();
  assert.equal(result.players_reset, 2);
  assert.equal(result.results_archived, 1);
  assert.equal(result.legacy_rooms_retired, 1);
  const after = await scalar(
    "select jsonb_build_object('profiles',(select jsonb_agg(to_jsonb(p) order by id) from profiles p),'achievements',(select jsonb_agg(to_jsonb(a) order by user_id) from user_achievements a),'answers',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from private.battle_answers a),'questions',(select jsonb_agg(to_jsonb(q) order by id) from private.arena_time_questions q)) as value",
  );
  assert.deepEqual(after, permanent);
  assert.equal(
    await scalar(
      "select count(*)::int as value from battle_matches where id=$1 and result_finalized",
      [oldMatch],
    ),
    1,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_results where reset_excluded_at is not null",
    ),
    1,
  );
  const x = await board();
  assert.equal(x.season.ranking_rules.initial_rp, 0);
  assert.equal(x.entries.length, 0);
  assert.equal(
    await scalar(
      "select bool_and(rp=0 and wins=0 and losses=0 and draws=0 and matches=0) as value from private.ranked_players",
    ),
    true,
  );
  const snapshot = await scalar<{
    players: { rp: number }[];
    classic_matches: unknown[];
  }>("select snapshot as value from private.ranked_test_resets");
  assert.deepEqual(
    snapshot.players.map((p) => p.rp).sort((a, b) => a - b),
    [988, 1012],
  );
  assert.equal(snapshot.classic_matches.length, 1);
  // Recovery data round-trips to the original typed rows without touching progression.
  assert.equal(
    await scalar(
      "select sum(rp)::int as value from jsonb_populate_recordset(null::private.ranked_players,(select snapshot->'players' from private.ranked_test_resets))",
    ),
    2000,
  );
  await rejected(cutover, /already performed/);
});

test("activation refuses the wrong month, a missing confirmation and any in-flight two-mode game", async () => {
  await rejected(
    () =>
      scalar(
        "select private.activate_unified_ranked_test('2095-02-01','RESET CURRENT TEST SEASON TO ZERO') as value",
      ),
    /season changed/,
  );
  await rejected(
    () =>
      scalar(
        "select private.activate_unified_ranked_test('2095-01-01','') as value",
      ),
    /confirmation/,
  );
  await db.exec(
    "insert into arena_time_matches(mode,duration_seconds) values('normal',180)",
  );
  await rejected(cutover, /Finish or cancel/);
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_test_resets",
    ),
    0,
  );
});

for (const mode of ["normal", "items"])
  test(`${mode}: server completion awards unified zero-start Elo, XP independently, and exactly once`, async () => {
    await cutover();
    let s = await engaged(mode);
    s = await finish(s);
    const rp = s.match!.result!.ranked;
    assert.ok(rp);
    assert.equal(rp.counted, true);
    assert.equal(rp.players[A]!.before, 0);
    assert.equal(rp.players[A]!.after, 12);
    assert.equal(rp.players[B]!.after, 0);
    const x = await board();
    assert.equal(x.your_position!.rp, 12);
    assert.equal(x.entries.find((p) => p.user_id === B)!.losses, 1);
    assert.equal(
      s.match!.result!.players.find((p) => p.user_id === A)!.xp_earned,
      100,
    );
    assert.equal(
      s.match!.result!.players.find((p) => p.user_id === B)!.xp_earned,
      50,
    );
    const xp = await scalar("select sum(total_xp)::int as value from profiles");
    for (let i = 0; i < 3; i++) {
      await call(A, "restore");
      await call(B, "restore");
      await db.query("select private.arena_time_finish($1,'time_limit')", [
        s.match!.id,
      ]);
    }
    assert.deepEqual((await board()).entries, x.entries);
    assert.equal(
      await scalar("select sum(total_xp)::int as value from profiles"),
      xp,
    );
    assert.equal(
      await scalar(
        "select count(*)::int as value from private.ranked_results where match_id=$1",
        [s.match!.id],
      ),
      1,
    );
    assert.equal(
      await scalar(
        "select mode as value from private.ranked_results where match_id=$1",
        [s.match!.id],
      ),
      mode,
    );
    assert.equal(
      await scalar("select rating as value from profiles where id=$1", [A]),
      1000,
    );
    assert.equal(
      await scalar("select wins as value from profiles where id=$1", [A]),
      1,
    );
    assert.equal(
      await scalar(
        "select count(*)::int as value from user_achievements where user_id=$1 and achievement_id='perfect_run'",
        [A],
      ),
      1,
    );
  });

test("Normal and Item share ten daily counted matches, reject the eleventh, and have no seasonal pair cap", async () => {
  await cutover();
  for (let n = 0; n < 10; n++) {
    const s = await finish(await engaged(n % 2 ? "items" : "normal"));
    assert.ok(s.match!.result!.ranked);
    assert.equal(
      s.match!.result!.ranked.counted,
      true,
      `Match ${n + 1} must count`,
    );
  }
  const x = await board();
  assert.equal(x.your_position!.matches, 10);
  assert.equal(x.season.ranking_rules.daily_pair_cap, 10);
  assert.equal(x.season.ranking_rules.season_pair_cap, null);
  const rejected = await finish(await engaged("items"));
  assert.ok(rejected.match!.result!.ranked);
  assert.equal(rejected.match!.result!.ranked.reason, "daily_pair_limit");
  assert.deepEqual((await board()).entries, x.entries);
  // Next KST day, same season/pair: counting resumes beyond the former season cap.
  await clock("2095-01-10T15:00:00Z");
  const next = await finish(await engaged("normal"));
  assert.ok(next.match!.result!.ranked);
  assert.equal(next.match!.result!.ranked.counted, true);
  assert.equal((await board()).your_position!.matches, 11);
});

test("draws use the same formula and preserve the zero floor", async () => {
  await cutover();
  const s = await finish(await engaged("items", A, B, false));
  assert.equal(s.match!.result!.winner, null);
  const x = await board();
  assert.equal(x.entries.length, 2);
  assert.ok(x.entries.every((p) => p.rp === 0 && p.draws === 1));
});

for (const mode of ["normal", "items"])
  test(`${mode}: cancellation, low activity, forfeits and disconnects use consistent eligibility without XP farming`, async () => {
    await cutover();
    let s = await call(A, "matchmake", { mode, duration_seconds: 180 });
    s = await call(A, "cancel", { match_id: s.match!.id });
    assert.ok(s.match!.result!.ranked);
    assert.equal(s.match!.result!.ranked.counted, false);
    assert.equal((await board()).entries.length, 0);
    s = await activate(mode);
    s = await finish(s);
    assert.ok(s.match!.result!.ranked);
    assert.equal(s.match!.result!.ranked.reason, "insufficient_activity");
    s = await activate(mode);
    for (let n = 0; n < 5; n++) await answer(A);
    const xp = await scalar("select sum(total_xp)::int as value from profiles");
    s = await call(B, "leave", { match_id: s.match!.id });
    assert.equal(s.match!.result!.winner, A);
    assert.ok(s.match!.result!.ranked);
    assert.equal(s.match!.result!.ranked.counted, true);
    assert.equal(
      await scalar("select sum(total_xp)::int as value from profiles"),
      xp,
    );
    s = await activate(mode);
    for (let n = 0; n < 5; n++) await answer(A);
    await db.query(
      "update private.arena_time_state set last_seen=private.arena_time_now()-interval '46 seconds' where match_id=$1 and user_id=$2",
      [s.match!.id, B],
    );
    s = await call(A, "restore");
    assert.equal(s.match!.result!.reason, "disconnect");
    assert.ok(s.match!.result!.ranked);
    assert.equal(s.match!.result!.ranked.counted, true);
    assert.equal((await board()).your_position!.matches, 2);
    assert.equal(
      await scalar("select sum(total_xp)::int as value from profiles"),
      xp,
    );
  });

test("integrity holds and duplicate verified identities still prevent seasonal awards", async () => {
  await cutover();
  await db.query(
    "insert into private.ranked_integrity values('2095-01-01',$1,true,'fixture hold',$2)",
    [A, C],
  );
  const s = await finish(await engaged());
  assert.ok(s.match!.result!.ranked);
  assert.equal(s.match!.result!.ranked.reason, "integrity_hold");
  assert.equal((await board()).entries.length, 0);
});

test("new monthly seasons start at zero without resetting historical or permanent progression", async () => {
  await cutover();
  await finish(await engaged());
  const prior = (await board()).entries;
  const xp = await scalar("select sum(total_xp)::int as value from profiles");
  await clock("2095-01-31T15:00:00Z");
  const next = await board();
  assert.equal(next.season.id, "2095-02-01");
  assert.equal(next.season.ranking_rules.initial_rp, 0);
  assert.equal(next.season.ranking_rules.daily_pair_cap, 10);
  assert.equal(next.season.ranking_rules.season_pair_cap, null);
  assert.equal(next.entries.length, 0);
  assert.deepEqual((await board(A, "2095-01-01")).entries, prior);
  assert.equal(
    await scalar("select sum(total_xp)::int as value from profiles"),
    xp,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_test_resets",
    ),
    1,
  );
});

test("legacy matchmaking/answers/rematches are not callable by browser or server role; protected ledger/reset deny direct writes", async () => {
  await cutover();
  for (const r of ["anon", "authenticated", "service_role"] as const) {
    for (const signature of [
      "battle_matchmake(uuid)",
      "battle_submit_answer(uuid,uuid,text,text,boolean)",
      "battle_rematch(uuid,uuid,text)",
      "private.activate_unified_ranked_test(date,text)",
    ])
      assert.equal(
        await scalar(
          "select has_function_privilege($1,$2,'execute') as value",
          [r, signature],
        ),
        false,
      );
    assert.equal(
      await scalar(
        "select has_table_privilege($1,'private.ranked_players','UPDATE') as value",
        [r],
      ),
      false,
    );
    assert.equal(
      await scalar(
        "select has_table_privilege($1,'private.ranked_test_resets','SELECT') as value",
        [r],
      ),
      false,
    );
  }
  assert.equal(
    await scalar(
      "select count(*)::int as value from pg_trigger where tgname='battle_ranked_completion'",
    ),
    0,
  );
  await assert.rejects(
    () => call(OUT, "matchmake", { mode: "normal", duration_seconds: 180 }),
    /verified|school|identity/i,
  );
  const s = await activate();
  await assert.rejects(
    () => call(C, "restore", { match_id: s.match!.id }),
    /access denied/i,
  );
});

for (const mode of ["normal", "items"])
  test(`${mode}: consent rematch preserves mode/duration, makes one game, restores both participants and cannot bypass caps`, async () => {
    await cutover();
    let s = await finish(await engaged(mode));
    const source = s.match!.id;
    s = await call(A, "rematch", { match_id: source, decision: "request" });
    assert.equal(s.rematch!.status, "requested");
    assert.equal((await call(B, "restore")).rematch!.opponent_id, B);
    await assert.rejects(
      () => call(C, "rematch", { match_id: source, decision: "accept" }),
      /access denied/i,
    );
    const accepted = await call(B, "rematch", {
      match_id: source,
      decision: "accept",
    });
    assert.notEqual(accepted.match!.id, source);
    assert.equal(accepted.match!.mode, mode);
    assert.equal(accepted.match!.duration_seconds, 180);
    assert.equal(accepted.match!.status, "countdown");
    assert.equal((await call(A, "restore")).match!.id, accepted.match!.id);
    assert.equal(
      (await call(B, "rematch", { match_id: source, decision: "accept" }))
        .match!.id,
      accepted.match!.id,
    );
    assert.equal(
      await scalar(
        "select count(*)::int as value from arena_time_players where is_current",
      ),
      2,
    );
    await advance(3);
    await call(A, "restore");
    await call(B, "restore");
    for (let n = 0; n < 5; n++) {
      await answer(A);
      await answer(B, false);
    }
    await finish(accepted);
    assert.equal((await board()).your_position!.matches, 2);
  });

test("rematch declines/expires and queue conflicts cannot create an extra game", async () => {
  await cutover();
  const s = await finish(await engaged());
  const id = s.match!.id;
  await call(A, "rematch", { match_id: id, decision: "request" });
  await advance(60);
  const expired = await call(B, "rematch", {
    match_id: id,
    decision: "accept",
  });
  assert.equal(expired.rematch!.status, "expired");
  assert.equal(
    await scalar(
      "select count(*)::int as value from arena_time_players where is_current",
    ),
    0,
  );
  assert.deepEqual(
    validateTimeCommand({
      action: "rematch",
      match_id: id,
      decision: "request",
    }),
    { action: "rematch", match_id: id, decision: "request" },
  );
  assert.throws(() =>
    validateTimeCommand({ action: "rematch", match_id: id, decision: "force" }),
  );
  assert.throws(() =>
    validateTimeCommand({
      action: "rematch",
      match_id: id,
      decision: "accept",
      opponent_id: C,
    }),
  );
});

test("all five Item Battle mechanics and the 2.5-second server penalty survive ranked integration", async () => {
  await cutover();
  let s = await activate("items");
  const id = s.match!.id;
  const item = async (user: string, kind: string) =>
    scalar<string>(
      "insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,$3,private.arena_time_now()) returning id as value",
      [id, user, kind],
    );
  await call(B, "item", { match_id: id, item_id: await item(B, "shield") });
  await call(A, "item", { match_id: id, item_id: await item(A, "blackout") });
  assert.equal((await call(B, "restore")).own!.shield, false);
  assert.equal((await call(B, "restore")).own!.effect, null);
  await advance(9);
  await call(B, "item", { match_id: id, item_id: await item(B, "reflect") });
  await call(A, "item", { match_id: id, item_id: await item(A, "shuffle") });
  s = await call(A, "restore");
  assert.equal(s.own!.effect!.kind, "shuffle");
  assert.equal((await call(B, "restore")).own!.reflect, false);
  await advance(9);
  await call(A, "item", {
    match_id: id,
    item_id: await item(A, "fifty_fifty"),
  });
  assert.equal((await call(A, "restore")).question!.choices.length, 2);
  s = await answer(A, false);
  const gate = s.own!.answer_available_at!;
  assert.equal(Date.parse(gate) - Date.parse(s.server_now), 2500);
  const next = s.question!;
  await rejected(
    () =>
      call(A, "answer", {
        match_id: id,
        instance_id: next.instance_id,
        choice_id: next.choices[0]!.id,
      }),
    /penalty/,
  );
  // Legitimate item commands stay usable during the answer penalty.
  await call(A, "item", { match_id: id, item_id: await item(A, "shield") });
  assert.equal((await call(A, "restore")).own!.shield, true);
  await clock(gate);
  for (let n = 0; n < 5; n++) {
    await answer(A);
    await answer(B);
  }
  s = await finish(s);
  assert.ok(s.match!.result!.ranked);
  assert.equal(s.match!.result!.ranked.counted, true);
});

test("both-disconnected and premature forfeits do not award RP or XP", async () => {
  await cutover();
  let s = await activate();
  s = await call(B, "leave", { match_id: s.match!.id });
  assert.ok(s.match!.result!.ranked);
  assert.equal(s.match!.result!.ranked.counted, false);
  s = await activate("items");
  await advance(46);
  s = await call(A, "restore");
  assert.equal(s.match!.status, "cancelled");
  assert.equal(s.match!.result!.reason, "both_disconnected");
  assert.ok(s.match!.result!.ranked);
  assert.equal(s.match!.result!.ranked.counted, false);
  assert.equal((await board()).entries.length, 0);
});

test("the recovery script actually restores the exact competitive snapshot, preserves permanent data and blocks new queues", async () => {
  await cutover();
  // Strip only transaction wrappers: the test already owns its rollback transaction.
  const restore = (
    await readFile(
      new URL(
        "../supabase/operations/restore-unified-test-snapshot.sql",
        import.meta.url,
      ),
      "utf8",
    )
  )
    .replace(/^begin;$/m, "")
    .replace(/^commit;$/m, "");
  await db.exec(restore);
  assert.equal((await board()).your_position!.rp, 1012);
  assert.equal((await board()).season.ranking_rules.initial_rp, 1000);
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_results where reset_excluded_at is not null",
    ),
    0,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from battle_match_players where is_current",
    ),
    1,
  );
  assert.equal(
    await scalar("select sum(total_xp)::int as value from profiles"),
    3000,
  );
  await assert.rejects(
    () => call(C, "matchmake", { mode: "items", duration_seconds: 180 }),
    /activation required/,
  );
  await rejected(cutover, /already performed/);
});

test("recovery refuses to discard any post-cutover gameplay", async () => {
  await cutover();
  await call(A, "matchmake", { mode: "normal", duration_seconds: 180 });
  const restore = (
    await readFile(
      new URL(
        "../supabase/operations/restore-unified-test-snapshot.sql",
        import.meta.url,
      ),
      "utf8",
    )
  )
    .replace(/^begin;$/m, "")
    .replace(/^commit;$/m, "");
  await rejected(() => db.exec(restore), /Post-cutover gameplay/);
});
