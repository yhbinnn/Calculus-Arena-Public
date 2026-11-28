import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { A, B, C, OUT, sessionId, setupBattleDb } from "./helpers/battle-db";
import type { AdminSeasonBoard, RankedResult, SeasonBoard } from "../src/features/seasons/types";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import { displayRp, formatRpChange } from "../src/features/seasons/rules";

const db = new PGlite();
const legacySeason = "2096-01-01";
const newSeason = "2096-02-01";
const newMonth = "2096-02-01T00:00:00+09:00";
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) =>
  scalar("select set_config('fixture.ranked_now',$1,false) as value", [stamp]);
const advance = (seconds: number) =>
  scalar("select set_config('fixture.ranked_now',(private.arena_time_now()+$1*interval '1 second')::text,false) as value", [seconds]);

async function asRole<T>(role: "authenticated" | "service_role", run: () => Promise<T>) {
  await db.exec("savepoint ranked_call");
  try {
    await db.exec(`set local role ${role}`);
    const result = await run();
    await db.exec("reset role; release ranked_call");
    return result;
  } catch (error) {
    await db.exec("rollback to ranked_call; release ranked_call");
    throw error;
  }
}

function call(user: string, action: string, payload: object = {}) {
  return asRole("service_role", () => scalar<TimeSnapshot>(
    "select arena_time_request($1,$2,$3::jsonb) as value",
    [user, action, JSON.stringify(payload)],
  ));
}

async function board(user: string, season?: string, admin = false) {
  await scalar("select set_config('request.jwt.claims',$1,true) as value", [
    JSON.stringify({ sub: user, session_id: sessionId(user), amr: [{ method: "oauth" }] }),
  ]);
  return asRole("authenticated", () => admin
    ? scalar<AdminSeasonBoard>("select ranked_admin_board($1) as value", [season ?? null])
    : scalar<SeasonBoard>("select ranked_board($1) as value", [season ?? null]));
}

async function start(a = A, b = B, countdown = false) {
  const settings = { mode: "items", duration_seconds: 210, unit_scope: "all" };
  const match_id = (await call(a, "matchmake", settings)).match!.id;
  assert.equal((await call(b, "matchmake", settings)).match!.id, match_id);
  await call(a, "ready", { match_id });
  const snapshot = await call(b, "ready", { match_id });
  if (!countdown) {
    await clock(snapshot.match!.started_at!);
    await call(a, "restore", { match_id });
    await call(b, "restore", { match_id });
  }
  return snapshot.match!;
}

async function answer(user: string, match_id: string, correct = true) {
  const snapshot = await call(user, "restore", { match_id });
  const instance_id = snapshot.question!.instance_id;
  const choice_id = await scalar<string>(
    `select i.choice_ids->>choice.key as value
     from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id
     cross join lateral jsonb_each_text(i.choice_ids) choice
     where i.id=$1 and (choice.key=q.correct_answer)=$2 order by choice.key limit 1`,
    [instance_id, correct],
  );
  await advance(3);
  return call(user, "answer", { match_id, instance_id, choice_id });
}

async function timeLimit(match: NonNullable<TimeSnapshot["match"]>, a = A, b = B) {
  // Keep the real heartbeat path alive without allowing the disconnect path
  // to take precedence over the time-limit cases being tested.
  await clock(new Date(Date.parse(match.ends_at!) - 1000).toISOString());
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1", [match.id]);
  await call(a, "restore", { match_id: match.id });
  await call(b, "restore", { match_id: match.id });
  await clock(match.ends_at!);
  return (await call(a, "restore", { match_id: match.id })).match!;
}

const privateResult = (match: string) =>
  scalar<RankedResult>("select payload as value from private.ranked_results where match_id=$1", [match]);
const career = (user: string) => scalar<{
  wins: number; losses: number; current_streak: number; best_streak: number; total_xp: number;
}>("select jsonb_build_object('wins',wins,'losses',losses,'current_streak',current_streak,'best_streak',best_streak,'total_xp',total_xp) as value from profiles where id=$1", [user]);
const badges = (user: string) => scalar<string[]>(
  "select coalesce(array_agg(achievement_id order by achievement_id),'{}') as value from user_achievements where user_id=$1", [user]);

before(async () => {
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true, true, true);
  await db.exec(`
      create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
      as $$select current_setting('fixture.ranked_now')::timestamptz$$;
      create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
      as $$select private.arena_time_now()$$;
    `);
  await clock("2095-12-10T00:00:00Z");
  await scalar("select private.sync_ranked_seasons() as value");
  await db.query(`insert into private.ranked_players(season_id,user_id,rp,matches,wins,first_ranked_at)
    values('2095-12-01',$1,400,1,1,private.ranked_clock())`, [C]);
  await clock("2096-01-10T00:00:00Z");
  await scalar("select private.activate_unified_ranked_test('2096-01-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  await db.query(`insert into private.ranked_players(season_id,user_id,rp,matches,wins,first_ranked_at)
    values($1,$2,147,4,4,private.ranked_clock()),($1,$3,800,0,0,private.ranked_clock())`, [legacySeason, A, C]);
  await db.exec(await readFile(new URL(
    "../supabase/migrations/20261124142105_ranked_competitive_integrity.sql",
    import.meta.url,
  ), "utf8"));
  await db.exec(await readFile(new URL(
    "../supabase/migrations/20261124144623_ranked_season_attribution.sql",
    import.meta.url,
  ), "utf8"));
  await db.query("update profiles set role='admin' where id=$1", [C]);
});
after(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

test("existing season Elo is preserved, official standings begin on the fifth counted match and rollover resets placements", async () => {
  const initial = await board(C);
  assert.equal(initial.season.ranking_rules.initial_rp, 0);
  assert.equal(initial.your_placement_matches, 0);
  assert.deepEqual(initial.entries, []);

  const provisional = await board(A);
  assert.equal(provisional.your_placement_matches, 4);
  assert.equal(provisional.your_position, null);
  assert.deepEqual(provisional.entries, []);
  const admin = await board(C, undefined, true) as AdminSeasonBoard;
  assert.deepEqual(admin.placement_entries, [{ user_id: A, display_name: "Fixture_0", matches: 4 }]);

  const match = await start();
  const result = (await call(B, "leave", { match_id: match.id })).match!.result!;
  assert.ok(result.ranked && result.ranked.counted);
  assert.equal(result.ranked.players[A]?.before, 147);
  assert.equal(result.ranked.players[B], undefined);
  assert.deepEqual(result.ranked.placement_completed, [A]);
  const placed = await board(A);
  assert.equal(placed.your_placement_matches, 5);
  assert.equal(placed.your_position?.rank, 1);
  assert.deepEqual(placed.entries.map(e => e.user_id), [A]);
  assert.equal(placed.entries[0]?.provisional_eligible, false);
  assert.equal((await board(B)).your_placement_matches, 1);

  const prior = await board(C, "2095-12-01");
  assert.ok(prior.season.finalized_at);
  assert.equal(prior.season.ranking_rules.placement_matches, undefined);
  assert.equal(prior.your_position?.rp, 400);
  assert.equal(prior.your_position?.rank, 1);
  await clock(newMonth);
  const next = await board(A);
  assert.equal(next.season.id, newSeason);
  assert.equal(next.season.ranking_rules.initial_rp, 1000);
  assert.equal(next.season.ranking_rules.k_factor, 24);
  assert.equal(next.season.ranking_rules.daily_pair_cap, 10);
  assert.equal(next.your_placement_matches, 0);
  assert.equal(next.your_position, null);
  assert.deepEqual(next.entries, []);
  assert.deepEqual((await board(A, legacySeason)).entries, placed.entries);
  assert.deepEqual(await board(C, "2095-12-01"), {
    ...prior,
    active_season: next.active_season,
    seasons: next.seasons,
  });

  const first = await start();
  const ranked = (await call(B, "leave", { match_id: first.id })).match!.result!.ranked;
  assert.ok(ranked);
  assert.deepEqual(ranked.players, {});
  assert.deepEqual(ranked.placements, { [A]: 1, [B]: 1 });
  assert.deepEqual(ranked.placement_completed, []);
  const ledger = await privateResult(first.id);
  assert.deepEqual(ledger.players, { [A]: { before: 1000, after: 1012 }, [B]: { before: 1000, after: 988 } });
  assert.equal(displayRp(ledger.players[A]!.before), 10_000);
  assert.equal(formatRpChange(ledger.players[A]!.after - ledger.players[A]!.before), "+120");
  assert.equal(formatRpChange(ledger.players[B]!.after - ledger.players[B]!.before), "-120");
});

test("pre-start cancellation, unilateral forfeit and 45-second disconnect settle consistently at zero attempts", async () => {
  await db.query("delete from private.ranked_players where season_id=$1", [legacySeason]);
  const beforeStart = await start(A, B, true);
  const cancelled = (await call(B, "leave", { match_id: beforeStart.id })).match!;
  assert.equal(cancelled.status, "cancelled");
  assert.equal((await privateResult(beforeStart.id)).counted, false);
  assert.equal((await board(A)).your_placement_matches, 0);

  const first = await start();
  const forfeit = (await call(B, "leave", { match_id: first.id })).match!;
  assert.equal(forfeit.result!.winner, A);
  assert.deepEqual((await privateResult(first.id)).players[B], { before: 0, after: 0 });
  const second = await start();
  await advance(44);
  assert.equal((await call(A, "restore", { match_id: second.id })).match?.status, "active");
  await advance(1);
  const disconnect = (await call(A, "restore", { match_id: second.id })).match!;
  assert.equal(disconnect.result!.reason, "disconnect");
  assert.equal(disconnect.result!.winner, A);
  assert.equal((await privateResult(second.id)).counted, true);
  assert.deepEqual(await career(A), { wins: 2, losses: 0, current_streak: 2, best_streak: 2, total_xp: 0 });
  assert.equal((await career(B)).losses, 2);
  assert.deepEqual(await badges(A), []);

  const both = await start();
  await advance(45);
  const abandoned = (await call(A, "restore", { match_id: both.id })).match!;
  assert.equal(abandoned.result!.reason, "both_disconnected");
  assert.equal((await privateResult(both.id)).counted, false);
  assert.equal((await board(A)).your_placement_matches, 2);
});

test("time limit voids total inactivity, awards the sole responder even at zero score, then uses score for both responders", async () => {
  await db.query("delete from private.ranked_players where season_id=$1", [legacySeason]);
  const idle = await start();
  assert.equal((await timeLimit(idle)).status, "cancelled");
  assert.equal((await privateResult(idle.id)).reason, "insufficient_activity");
  assert.deepEqual((await board(A)).entries, []);

  const solo = await start();
  await answer(A, solo.id, false);
  const winner = await timeLimit(solo);
  assert.equal(winner.result!.players[0]?.score, 0);
  assert.equal(winner.result!.winner, A);
  assert.equal((await privateResult(solo.id)).counted, true);
  assert.equal((await career(A)).total_xp, 0);

  const scored = await start();
  await answer(A, scored.id, false);
  await answer(B, scored.id);
  assert.equal((await timeLimit(scored)).result!.winner, B);
  assert.equal((await career(A)).current_streak, 0);

  const tie = await start();
  await answer(A, tie.id);
  await answer(B, tie.id);
  const draw = await timeLimit(tie);
  assert.equal(draw.result!.winner, null);
  assert.equal((await privateResult(tie.id)).counted, true);
  assert.equal((await career(B)).current_streak, 0);
  assert.equal((await board(B)).your_placement_matches, 3);
});

test("eligible timed progression is paid once and exclusion blocks RP, stats, XP and achievements", async () => {
  await db.query("delete from private.ranked_players where season_id=$1", [legacySeason]);
  const match = await start();
  for (let i = 0; i < 5; i++) {
    await answer(A, match.id);
    if (i < 4) await answer(B, match.id, false);
  }
  const settled = await timeLimit(match);
  assert.equal(settled.result!.players.find(p => p.user_id === A)!.xp_earned, 100);
  assert.equal(settled.result!.players.find(p => p.user_id === B)!.xp_earned, 0);
  assert.deepEqual(await badges(A), ["first_blood", "perfect_run"]);
  const initial = await career(A);
  const recorded = await privateResult(match.id);
  await db.query("select private.arena_time_finish($1,'time_limit')", [match.id]);
  assert.deepEqual((await call(B, "restore", { match_id: match.id })).match!.result, settled.result);
  assert.deepEqual(await career(A), initial);
  assert.deepEqual(await privateResult(match.id), recorded);
  assert.equal((await board(A)).your_placement_matches, 1);

  for (let i = 1; i < 10; i++) {
    const game = await start();
    await call(B, "leave", { match_id: game.id });
  }
  const cappedCareer = await career(A);
  const capped = await start();
  for (let i = 0; i < 5; i++) await answer(A, capped.id);
  const excluded = await timeLimit(capped);
  assert.equal((await privateResult(capped.id)).reason, "daily_pair_limit");
  assert.equal(excluded.result!.players.find(p => p.user_id === A)!.xp_earned, 0);
  assert.deepEqual(await career(A), cappedCareer);
  assert.deepEqual(await badges(A), ["first_blood", "perfect_run"]);
  assert.equal((await board(A)).your_position?.matches, 10);

  await db.query("insert into private.ranked_integrity(season_id,user_id,confirmed,reason,reviewer) values($1,$2,true,'fixture integrity review',$3)", [legacySeason, B, C]);
  const held = await start();
  for (let i = 0; i < 5; i++) await answer(A, held.id);
  assert.equal((await timeLimit(held)).result!.players.find(p => p.user_id === A)!.xp_earned, 0);
  assert.equal((await privateResult(held.id)).reason, "integrity_hold");

  await db.query("update profiles set email=(select upper(email) from profiles where id=$1) where id=$2", [A, OUT]);
  const duplicate = await start(A, C);
  for (let i = 0; i < 5; i++) await answer(A, duplicate.id);
  assert.equal((await timeLimit(duplicate, A, C)).result!.players.find(p => p.user_id === A)!.xp_earned, 0);
  assert.equal((await privateResult(duplicate.id)).reason, "duplicate_identity");
  assert.deepEqual(await career(A), cappedCareer);
  assert.deepEqual(await badges(A), ["first_blood", "perfect_run"]);
  assert.equal((await board(C)).your_placement_matches, 0);

  // Two further eligible wins are needed. Neither the excluded matches
  // nor the forfeits advanced the performance achievement.
  await db.query("update profiles set email='fixture3@example.com' where id=$1", [OUT]);
  const eligible = await start(A, C);
  for (let i = 0; i < 5; i++) await answer(A, eligible.id);
  assert.equal((await timeLimit(eligible, A, C)).result!.winner, A);
  assert.deepEqual(await badges(A), ["first_blood", "perfect_run"]);
  assert.equal((await board(A)).your_position?.provisional_eligible, true);

  const thirdEligibleWin = await start(A, C);
  for (let i = 0; i < 5; i++) await answer(A, thirdEligibleWin.id);
  assert.equal((await timeLimit(thirdEligibleWin, A, C)).result!.winner, A);
  assert.deepEqual(await badges(A), ["first_blood", "hot_streak", "perfect_run"]);
});

test("fresh activation keeps the 1,000 Elo season policy and Elo preserves the 400-point scale", async () => {
  await db.exec("delete from private.ranked_test_resets");
  await clock(newMonth);
  await scalar("select private.activate_unified_ranked_test('2096-02-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  assert.equal((await board(A)).season.ranking_rules.initial_rp, 1000);
  assert.equal(await scalar("select private.ranked_elo_delta(1000,1200,1,24) as value"), 18);
  assert.equal(await scalar("select private.ranked_elo_delta(1000,1200,0,24) as value"), -6);
  assert.equal(await scalar("select private.ranked_elo_delta(1000,1200,0.5,24) as value"), 6);
});

test("rollover leaves outstanding games in their start month and freezes only after the last settles", async () => {
  await clock("2096-01-31T23:59:30+09:00");
  const old = await start();
  await answer(A, old.id);
  await answer(B, old.id, false);
  const outstanding = await start(C, OUT);

  await clock(newMonth);
  const active = await board(A);
  assert.equal(active.season.id, newSeason);
  assert.equal(active.your_placement_matches, 0);
  assert.equal((await board(A, legacySeason)).season.finalized_at, null);

  const late = await timeLimit(old);
  assert.equal(late.result!.winner, A);
  const ledger = await privateResult(old.id);
  assert.equal(ledger.season_id, legacySeason);
  assert.deepEqual(ledger.placement_completed, [A]);
  assert.equal(ledger.players[A]?.before, 147);
  assert.equal(await scalar("select kst_day::text as value from private.ranked_results where match_id=$1", [old.id]), "2096-02-01");
  assert.equal((await board(A, legacySeason)).season.finalized_at, null);
  assert.equal((await board(A, legacySeason)).your_position?.matches, 5);

  // Delayed traffic sees both disconnected. The cancelled match releases the
  // season as soon as its terminal record is written.
  const abandoned = (await call(C, "restore", { match_id: outstanding.id })).match!;
  assert.equal(abandoned.result?.reason, "both_disconnected");
  assert.equal((await privateResult(outstanding.id)).season_id, legacySeason);
  const frozen = await board(A, legacySeason);
  assert.ok(frozen.season.finalized_at);
  assert.equal(frozen.your_position?.matches, 5);
  assert.equal(frozen.your_position?.rp, ledger.players[A]?.after);
  assert.deepEqual((await call(B, "restore", { match_id: old.id })).match?.result, late.result);
  assert.deepEqual(await board(A, legacySeason), frozen);

  const fresh = await start();
  await call(B, "leave", { match_id: fresh.id });
  assert.equal((await privateResult(fresh.id)).season_id, newSeason);
  assert.equal((await privateResult(fresh.id)).players[A]?.before, 1000);
  assert.equal((await board(A)).your_placement_matches, 1);
});

test("ready and rematch countdowns use the official start, including a start exactly at KST midnight", async () => {
  await clock("2096-01-31T23:59:40+09:00");
  const first = await start();
  await call(B, "leave", { match_id: first.id });
  await call(A, "rematch", { match_id: first.id, decision: "request" });

  await clock("2096-01-31T23:59:57+09:00");
  const rematch = (await call(B, "rematch", { match_id: first.id, decision: "accept" })).match!;
  assert.equal(Date.parse(rematch.started_at!), Date.parse(newMonth));
  const readyQueue = await start(C, OUT, true);
  assert.equal(Date.parse(readyQueue.started_at!), Date.parse(newMonth));

  await clock(newMonth);
  assert.ok((await board(A, legacySeason)).season.finalized_at);
  await call(B, "leave", { match_id: rematch.id });
  await call(OUT, "leave", { match_id: readyQueue.id });
  for (const match of [rematch, readyQueue]) {
    const result = await privateResult(match.id);
    assert.equal(result.season_id, newSeason);
    assert.equal(result.counted, true);
  }
});

test("pre-upgrade already-closed seasons are never reopened for a late match", async () => {
  await clock("2096-01-31T23:59:45+09:00");
  const old = await start();
  await answer(A, old.id);
  // Represents a season already frozen by the pre-upgrade implementation.
  await clock(newMonth);
  await db.query("update public.ranked_seasons set finalized_at=private.ranked_clock() where id=$1", [legacySeason]);
  const frozen = await board(A, legacySeason);
  const careerBefore = await career(A);
  const late = await timeLimit(old);
  assert.ok(late.result?.ranked);
  assert.equal(late.result.ranked.season_id, legacySeason);
  assert.equal(late.result.ranked.reason, "season_closed");
  assert.equal(late.result.ranked.counted, false);
  assert.equal(await scalar("select count(*)::int as value from private.ranked_results where match_id=$1", [old.id]), 0);
  assert.deepEqual(await career(A), careerBefore);
  assert.deepEqual(await board(A, legacySeason), frozen);
  assert.equal((await board(A)).your_placement_matches, 0);
});

test("the ten-per-pair KST settlement-day cap spans start seasons", async () => {
  await clock("2096-01-31T23:59:55+09:00");
  const old = await start();
  await clock(newMonth);
  await call(B, "leave", { match_id: old.id });
  assert.equal((await privateResult(old.id)).season_id, legacySeason);
  for (let i = 0; i < 10; i++) {
    const next = await start();
    await call(B, "leave", { match_id: next.id });
    const result = await privateResult(next.id);
    assert.equal(result.season_id, newSeason);
    assert.equal(result.reason, i === 9 ? "daily_pair_limit" : "ranked");
    if (i === 4) assert.deepEqual(result.placement_completed, [A, B]);
    if (i === 5) assert.deepEqual(result.placement_completed, []);
  }
  assert.equal((await board(A)).your_position?.matches, 9);
});
