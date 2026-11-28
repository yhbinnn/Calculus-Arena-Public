import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AchievementCard } from "../src/components/arena/achievement-card";
import { achievementCollection, activeAchievements } from "../src/features/progression/catalog";
import { validateTimeCommand } from "../src/features/time-attack/request";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import { A, B, C, setupBattleDb } from "./helpers/battle-db";

const db = new PGlite();
const clock = (stamp: string) => db.query("select set_config('fixture.release_now',$1,false)", [stamp]);
const migrations = new URL("../supabase/migrations/", import.meta.url);
const sql = (file: string) => readFile(new URL(file, migrations), "utf8");
const availability = "20261124221113_final_release_availability.sql";
const settings = (unit_scope: number | "all") => ({ mode: "items", duration_seconds: 210, unit_scope });
async function value<T>(query: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(query, args)).rows[0]!.value;
}
function call(user: string, action: string, payload: object = {}) {
  return value<TimeSnapshot>("select public.arena_time_request($1,$2,$3::jsonb) as value", [user, action, JSON.stringify(payload)]);
}
async function start(unit: number | "all") {
  const match_id = (await call(A, "matchmake", settings(unit))).match!.id;
  assert.equal((await call(B, "matchmake", settings(unit))).match!.id, match_id);
  await call(A, "ready", { match_id });
  const ready = (await call(B, "ready", { match_id })).match!;
  await clock(ready.started_at!);
  return (await call(A, "restore", { match_id })).match!;
}
const awards = (user: string) => value<string[]>("select array_agg(achievement_id order by achievement_id) as value from user_achievements where user_id=$1", [user]);
const deckUnits = (match: string) => value<number[]>(`select array_agg(distinct q.unit order by q.unit) as value
  from private.arena_time_decks d join private.arena_time_questions q on q.id=any(d.question_ids) where d.match_id=$1`, [match]);

before(async () => {
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true, true, true);
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
    as $$select current_setting('fixture.release_now')::timestamptz$$;
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
    as $$select private.arena_time_now()$$;`);
  await clock("2098-04-10T00:00:00Z");
  await value("select private.activate_unified_ranked_test('2098-04-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  for (const file of [
    "20261124142105_ranked_competitive_integrity.sql",
    "20261124144623_ranked_season_attribution.sql",
    "20261124150111_ranked_achievement_collection.sql",
    "20261124160719_lifetime_levels_season_rewards.sql",
  ]) await db.exec(await sql(file));
  await db.exec(`insert into private.arena_time_questions
    (id,unit,topic,difficulty,target_seconds,question,choices,correct_answer,explanation,publication_status,
     validation_status,source_type,schema_version,image_sha256,image_width,image_height)
    select 'CA-abcdeffedcba0123-Q'||lpad((u*10+i)::text,4,'0'),u,'QA',2,30,'','{"A":null,"B":null,"C":null,"D":null}',
      'A','','published','validated','external','2.0',lpad((u*10+i)::text,64,'0'),800,500
      from generate_series(1,10) u cross join generate_series(1,4) i`);
});
after(() => db.close());

test("ranked commands accept All Units and Units 1–4, with a Coming Soon rejection for Units 5–10", () => {
  for (const unit of ["all", 1, 2, 3, 4] as const) {
    assert.equal(validateTimeCommand({ action: "matchmake", ...settings(unit) }).action, "matchmake");
  }
  for (const unit of [5, 6, 7, 8, 9, 10]) {
    assert.throws(() => validateTimeCommand({ action: "matchmake", ...settings(unit) }), /Coming Soon/);
  }
});

test("collection keeps both definitions and historical cards outside its 38 available achievements", () => {
  const paused = achievementCollection.filter(badge => badge.comingSoon).map(badge => badge.id);
  assert.deepEqual(paused, ["curve_whisperer", "calculus_master"]);
  assert.equal(activeAchievements.length, 38);
  for (const id of paused) {
    assert.ok(!activeAchievements.some(badge => badge.id === id));
    const locked = renderToStaticMarkup(createElement(AchievementCard, { id, unlocked: false, progress: { value: 3 } }));
    assert.match(locked, /Coming Soon/);
    assert.doesNotMatch(locked, /<progress/);
    assert.match(renderToStaticMarkup(createElement(AchievementCard, { id, unlocked: true })), /Unlocked/);
  }
});

test("cutover protects old decks and unlocks and limits fresh ranked matches and rematches", async () => {
  const historic = await start(5);
  await call(A, "leave", { match_id: historic.id });
  const oldResult = await value("select result as value from arena_time_matches where id=$1", [historic.id]);
  await db.query(`insert into user_achievements(user_id,achievement_id,unlocked_at)
    select $1,id,'2026-11-01' from private.achievement_catalog where id in ('curve_whisperer','calculus_master')`, [C]);
  await db.query("update profiles set equipped_title_id='curve_whisperer' where id=$1", [C]);
  const oldUnlocks = await value("select jsonb_agg(to_jsonb(a) order by achievement_id) as value from user_achievements a where user_id=$1", [C]);

  const waiting = (await call(A, "matchmake", settings("all"))).match!;
  assert.ok((await deckUnits(waiting.id)).includes(5));
  const upgrade = await sql(availability);
  await assert.rejects(db.exec(upgrade), /Drain waiting, ready and countdown/);
  await db.exec("rollback");
  await call(A, "cancel", { match_id: waiting.id });
  await db.exec(upgrade);

  assert.deepEqual(await value("select result as value from arena_time_matches where id=$1", [historic.id]), oldResult);
  assert.deepEqual(await deckUnits(historic.id), [5]);
  assert.deepEqual(await value("select jsonb_agg(to_jsonb(a) order by achievement_id) as value from user_achievements a where user_id=$1", [C]), oldUnlocks);
  assert.equal(await value("select equipped_title_id as value from profiles where id=$1", [C]), "curve_whisperer");
  await assert.rejects(call(A, "rematch", { match_id: historic.id, decision: "request" }), /Coming Soon/);
  for (const unit of [5, 6, 7, 8, 9, 10]) await assert.rejects(call(A, "matchmake", settings(unit)), /Coming Soon/);
  for (const unit of [1, 2, 3, 4]) {
    const match = (await call(A, "matchmake", settings(unit))).match!;
    assert.deepEqual(await deckUnits(match.id), [unit]);
    await call(A, "cancel", { match_id: match.id });
  }
  await db.query(`insert into user_achievements(user_id,achievement_id)
    select $1,id from private.achievement_catalog where metric in ('unit_1','unit_2','unit_3','unit_4')`, [A]);
  await db.query(`insert into private.achievement_questions
    select $1,'historical-unit-five-'||i,5,now(),gen_random_uuid(),true,true,false from generate_series(1,20) i`, [A]);
  assert.equal(await value("select count(*)::int as value from private.achievement_progress($1) where eligible and id in ('curve_whisperer','calculus_master')", [A]), 2);
  const match = await start("all");
  assert.deepEqual(await deckUnits(match.id), [1, 2, 3, 4]);
  await call(B, "leave", { match_id: match.id });
  const unlocked = await awards(A);
  assert.ok(unlocked.includes("first_blood"));
  assert.ok(!unlocked.includes("curve_whisperer") && !unlocked.includes("calculus_master"));
  await call(A, "rematch", { match_id: match.id, decision: "request" });
  const again = (await call(B, "rematch", { match_id: match.id, decision: "accept" })).match!;
  assert.notEqual(again.id, match.id);
  assert.deepEqual(await deckUnits(again.id), [1, 2, 3, 4]);
});
