import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B } from "./helpers/battle-db";
import { rankedBattleSettings } from "../src/features/time-attack/rules";
import { type UnitScope } from "../src/features/time-attack/unit-scope";
import type { TimeSnapshot } from "../src/features/time-attack/types";

const db = new PGlite();
const historical = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) => scalar("select set_config('fixture.fixed_now',$1,true) as value", [stamp]);
const advance = (seconds: number) => scalar("select set_config('fixture.fixed_now',(private.arena_time_now()+$1*interval '1 second')::text,true) as value", [seconds]);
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
    await database.query("insert into arena_time_matches(id,mode,duration_seconds,status,finalized_at) values($1,'normal',180,'cancelled','2095-01-01')", [historical]);
  }, true, true, true, true, true, true, true);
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

async function give(user: string, kind: string) {
 return scalar<string>("insert into private.arena_time_items(match_id,user_id,kind,awarded_at) select match_id,$1,$2,private.arena_time_now() from arena_time_players where user_id=$1 and is_current returning id as value", [user,kind]);
}

test('both players receive exactly one random starting item on the active transition, including restores and retries',async()=>{
 const s=await active();
 for(const user of [A,B]) {
  for(let n=0;n<3;n++) {
   const view=await call(user,'restore');assert.equal(view.own!.inventory.length,1);
   assert.ok(['blackout','freeze','shield','shuffle','fifty_fifty','double_points'].includes(view.own!.inventory[0]!.kind));
  }
 }
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_events where match_id=$1 and kind='item_acquired'",[s.match!.id]),2);
 assert.equal(await scalar("select bool_and(starting_item_granted) as value from private.arena_time_state where match_id=$1",[s.match!.id]),true);
 assert.equal(Date.parse(s.match!.ends_at!)-Date.parse(s.match!.started_at!),210000);
});
test('no reward in waiting/ready/countdown; two-slot cap preserves correct-answer reward and weights',async()=>{
 let s=await call(A,'matchmake',settings());assert.equal(s.own!.inventory.length,0);
 await call(B,'matchmake',settings());await call(A,'ready',{match_id:s.match!.id});s=await call(B,'ready',{match_id:s.match!.id});
 assert.equal(s.match!.status,'countdown');assert.equal(s.own!.inventory.length,0);
 await clock(s.match!.started_at!);s=await call(A,'restore');assert.equal(s.own!.inventory.length,1);
 s=await answer(A,true);assert.equal(s.own!.inventory.length,2);
 const ids=s.own!.inventory.map(i=>i.id);s=await answer(A,true);assert.deepEqual(s.own!.inventory.map(i=>i.id),ids);
 s=await answer(B,false);assert.equal(s.own!.inventory.length,1);
 assert.equal(await scalar("select (rules->>'inventory_capacity')::integer as value from private.arena_time_config"),2);
 assert.deepEqual(await scalar("select rules->'weights' as value from private.arena_time_config"),{blackout:15,freeze:15,shield:25,shuffle:15,fifty_fifty:15,double_points:15});
});
for(const kind of ['shield','blackout','freeze','shuffle','fifty_fifty','double_points'])test(`${kind}: consume one instance only; repeated request cannot consume its twin`,async()=>{
 const s=await active();await db.exec('delete from private.arena_time_items');
 const first=await give(A,kind),second=await give(A,kind);
 await call(A,'item',{match_id:s.match!.id,item_id:first});
 let own=(await call(A,'restore')).own!;assert.deepEqual(own.inventory.map(i=>i.id),[second]);
 for(let n=0;n<3;n++)await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:first}),/already consumed/);
 own=(await call(A,'restore')).own!;assert.deepEqual(own.inventory.map(i=>i.id),[second]);
 assert.equal(await scalar('select count(*)::integer as value from private.arena_time_items where match_id=$1 and consumed_at is not null',[s.match!.id]),1);
 assert.equal((await call(A,'restore')).players.find(p=>p.user_id===A)!.items_used,1);
 if(kind==='shield'||kind==='double_points'||kind==='fifty_fifty') {
  await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:second}));
  assert.deepEqual((await call(A,'restore')).own!.inventory.map(i=>i.id),[second],'failed effect rolls back its item claim');
 }
});
test('ranked completion and accepted rematch grant each player a new start reward exactly once',async()=>{
 let s=await active(2);for(let n=0;n<5;n++){s=await answer(A,true);await answer(B,false);}
 await clock(s.match!.ends_at!);await db.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match!.id]);
 s=await call(A,'restore');const rp=s.match!.result!.ranked;assert.ok(rp&&rp.counted);assert.equal(rp.players[A]!.after-rp.players[A]!.before,12);
 await call(A,'rematch',{match_id:s.match!.id,decision:'request'});const again=await call(B,'rematch',{match_id:s.match!.id,decision:'accept'});
 assert.notEqual(again.match!.id,s.match!.id);assert.equal(again.own!.inventory.length,0);
 await clock(again.match!.started_at!);
 for(const user of [A,B])for(let n=0;n<2;n++)assert.equal((await call(user,'restore')).own!.inventory.length,1);
});
