import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B, C, sessionId } from "./helpers/battle-db";
import { validateTimeCommand } from "../src/features/time-attack/request";
import { rankedBattleSettings } from "../src/features/time-attack/rules";
import { unitScopes, type UnitScope } from "../src/features/time-attack/unit-scope";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import type { SeasonBoard } from "../src/features/seasons/types";
import { TimeHUD } from "../src/components/time-attack/hud";

const db = new PGlite();
const historical = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
let protectedDefinitions: unknown;
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) => scalar("select set_config('fixture.fixed_now',$1,true) as value", [stamp]);
const advance = (seconds: number) => scalar("select set_config('fixture.fixed_now',(private.arena_time_now()+$1*interval '1 second')::text,true) as value", [seconds]);
const definitions = () => scalar(`select jsonb_object_agg(oid::regprocedure::text,pg_get_functiondef(oid)) as value from pg_proc where oid in(
 'private.record_arena_ranked(uuid,text,uuid)'::regprocedure,
 'private.ranked_elo_delta(integer,integer,numeric,integer)'::regprocedure,
 'private.arena_time_finish(uuid,text,uuid)'::regprocedure,
 'private.arena_time_settle(uuid)'::regprocedure,
 'private.arena_time_use(uuid,uuid,uuid)'::regprocedure,
 'private.arena_time_scoring_v2(jsonb,text[])'::regprocedure)`);
async function call(user: string, action: string, payload: object = {}) {
  await db.exec("savepoint service_call; set local role service_role");
  try {
    const result = await scalar<TimeSnapshot>("select public.arena_time_request($1,$2,$3::jsonb) as value", [user, action, JSON.stringify(payload)]);
    await db.exec("reset role; release service_call");
    return result;
  } catch (error) {
    await db.exec("rollback to service_call; reset role; release service_call");
    throw error;
  }
}
const settings = (scope: UnitScope = "all") => ({ mode: rankedBattleSettings.mode, duration_seconds: rankedBattleSettings.durationSeconds, unit_scope: scope });
async function active(scope: UnitScope = "all") {
  const first = await call(A, "matchmake", settings(scope));
  const second = await call(B, "matchmake", settings(scope));
  assert.equal(first.match!.id, second.match!.id);
  await call(A, "ready", { match_id: first.match!.id });
  const countdown = await call(B, "ready", { match_id: first.match!.id });
  assert.equal(Date.parse(countdown.match!.ends_at!) - Date.parse(countdown.match!.started_at!), 210_000);
  assert.equal(countdown.match!.mode, "items");
  assert.equal(countdown.match!.duration_seconds, 210);
  await clock(countdown.match!.started_at!);
  return call(A, "restore");
}
async function answer(user: string, correct: boolean) {
  let snapshot = await call(user, "restore");
  if (snapshot.own?.answer_available_at && Date.parse(snapshot.own.answer_available_at) > Date.parse(snapshot.server_now)) {
    await clock(snapshot.own.answer_available_at);
    snapshot = await call(user, "restore");
  }
  const row = await scalar<{ tokens: Record<string, string>; key: string }>("select jsonb_build_object('tokens',i.choice_ids,'key',q.correct_answer) as value from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id where i.id=$1", [snapshot.question!.instance_id]);
  await advance(1);
  return call(user, "answer", { match_id: snapshot.match!.id, instance_id: snapshot.question!.instance_id, choice_id: row.tokens[correct ? row.key : Object.keys(row.tokens).find(key => key !== row.key)!] });
}
before(async () => {
  await setupBattleDb(db, true, true, async (database, file) => {
    if (!file.endsWith("_fixed_item_ranked_battles.sql")) return;
    protectedDefinitions = await definitions();
    await database.query("insert into arena_time_matches(id,mode,duration_seconds,status,finalized_at) values($1,'normal',180,'cancelled','2095-01-01')", [historical]);
  }, true, true, true, true);
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select current_setting('fixture.fixed_now')::timestamptz$$;
   create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$;`);
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await clock("2096-01-10T00:00:00Z");
  await scalar("select private.activate_unified_ranked_test('2096-01-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  // Synthetic eligible questions cover every existing unit selection.
  await db.exec("update private.arena_time_questions set publication_status='archived'");
  for (let unit = 1; unit <= 4; unit++) for (let difficulty = 1; difficulty <= 5; difficulty++) {
    await db.query(`insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,validation_status,publication_status)
     values($1,$2,'Fixture','Fixture',$3,30,$1,'{"A":"a","B":"b","C":"c","D":"d"}','A','Synthetic explanation','validated','published')`, [`FIXED-${unit}-${difficulty}`, unit, difficulty]);
  }
});
afterEach(() => db.exec("rollback"));

test("migration preserves historical matches and leaves ranked calculation, finalization and item functions unchanged", async () => {
  assert.deepEqual(await definitions(), protectedDefinitions);
  assert.deepEqual((await db.query("select mode,duration_seconds,status from arena_time_matches where id=$1", [historical])).rows[0], { mode: "normal", duration_seconds: 180, status: "cancelled" });
});

test("HTTP and database reject Normal, old durations, missing settings and tampered units", async () => {
  assert.deepEqual(validateTimeCommand({ action: "matchmake", ...settings(2) }), { action: "matchmake", ...settings(2) });
  for (const invalid of [
    { ...settings(), mode: "normal" }, { ...settings(), duration_seconds: 180 },
    { ...settings(), duration_seconds: 300 }, { ...settings(), duration_seconds: 211 },
    { ...settings(), duration_seconds: "210" }, { mode: "items" }, {},
    { ...settings(), unit_scope: 11 },
  ]) {
    assert.throws(() => validateTimeCommand({ action: "matchmake", ...invalid }));
    // SQL already requires an integer; JSON strings retain the pre-existing cast behavior.
    if (!("duration_seconds" in invalid) || invalid.duration_seconds !== "210") await assert.rejects(call(A, "matchmake", invalid));
  }
});

for (const scope of (["all", 1, 2, 3, 4] as const)) test(`Item Battle / ${scope}: shared unit deck, fixed server deadline and displayed 3:30`, async () => {
  const snapshot = await active(scope);
  assert.equal(snapshot.match!.unit_scope, scope === "all" ? null : scope);
  const units = await scalar<number[]>("select array_agg(distinct q.unit order by q.unit) as value from private.arena_time_decks d join private.arena_time_questions q on q.id=any(d.question_ids) where d.match_id=$1", [snapshot.match!.id]);
  assert.deepEqual(units, scope === "all" ? [1, 2, 3, 4] : [scope]);
  assert.match(renderToStaticMarkup(createElement(TimeHUD, { snapshot, playerId: A, now: Date.parse(snapshot.server_now) })), /3:30/);
  await clock(new Date(Date.parse(snapshot.match!.ends_at!) - 1).toISOString());
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1", [snapshot.match!.id]);
  assert.equal((await call(A, "restore")).match!.status, "active");
  await clock(snapshot.match!.ends_at!);
  assert.equal((await call(A, "restore")).match!.status, "completed");
});

test("matchmaking keeps different unit pools separate", async () => {
  const one = await call(A, "matchmake", settings(1));
  const two = await call(B, "matchmake", settings(2));
  const peer = await call(C, "matchmake", settings(1));
  assert.notEqual(one.match!.id, two.match!.id);
  assert.equal(peer.match!.id, one.match!.id);
});

test("completed 210-second Item Battle records the existing RP delta exactly once and rematches use fixed settings", async () => {
  let snapshot = await active(2);
  for (let i = 0; i < 5; i++) { snapshot = await answer(A, true); await answer(B, false); }
  await clock(snapshot.match!.ends_at!);
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1", [snapshot.match!.id]);
  snapshot = await call(A, "restore");
  assert.equal(snapshot.match!.status, "completed");
  assert.equal(snapshot.match!.result!.winner, A);
  const ranked = snapshot.match!.result!.ranked;
  assert.ok(ranked && ranked.counted);
  const winner = ranked.players[A]!, loser = ranked.players[B]!;
  const delta = await scalar<number>("select private.ranked_elo_delta($1,$2,1,24) as value", [winner.before, loser.before]);
  assert.equal(delta, 12);
  assert.equal(winner.after, winner.before + delta);
  const persisted = await scalar<number>("select rp as value from private.ranked_players where season_id=$1 and user_id=$2", [ranked.season_id, A]);
  assert.equal(persisted, winner.after);
  const result = snapshot.match!.result;
  assert.deepEqual((await call(A, "restore")).match!.result, result);
  assert.equal(await scalar("select rp as value from private.ranked_players where season_id=$1 and user_id=$2", [ranked.season_id, A]), persisted);
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: A, session_id: sessionId(A), amr: [{ method: "oauth" }] })]);
  await db.exec("set local role authenticated");
  const board = await scalar<SeasonBoard>("select ranked_board(null) as value");
  await db.exec("reset role");
  assert.equal(board.your_position!.rp, winner.after);
  // A historical source's settings must never leak into a newly accepted rematch.
  await db.query("update arena_time_matches set mode='normal',duration_seconds=180,ends_at=started_at+interval '180 seconds' where id=$1", [snapshot.match!.id]);
  await call(A, "rematch", { match_id: snapshot.match!.id, decision: "request" });
  const again = await call(B, "rematch", { match_id: snapshot.match!.id, decision: "accept" });
  assert.equal(again.match!.mode, "items");
  assert.equal(again.match!.duration_seconds, 210);
  assert.equal(again.match!.unit_scope, 2);
  assert.equal(Date.parse(again.match!.ends_at!) - Date.parse(again.match!.started_at!), 210_000);
});

test("lobby offers only unit selection, a fixed match summary and the battle action", async () => {
  const require = createRequire(import.meta.url);
  require.extensions[".css"] = (module) => { module.exports = {}; };
  const { RankedLobby } = await import("../src/components/time-attack/ranked-lobby");
  const html = renderToStaticMarkup(createElement(RankedLobby, {
    player: { id: A, nickname: "Fixture", hasPhoto: false, rating: 1000, kind: "student" },
    totalXp: 0, unitScope: "all", onUnitScope: () => {}, onFind: () => {}, loading: false, busy: false,
  }));
  assert.equal((html.match(/<select/g) ?? []).length, 1);
  assert.match(html, /Question pool/);
  assert.match(html, /3 min 30 sec/);
  assert.match(html, /Item Battle/);
  assert.doesNotMatch(html, /Normal|Battle mode|lobby-duration|3 minutes<|5 minutes</);
  for (const scope of unitScopes) assert.ok(html.includes(`value="${scope}"`));
});
