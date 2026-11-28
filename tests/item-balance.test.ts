import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";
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
  }, true, true, true, true, true);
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
async function use(user: string, kind: string) {
 const id=await give(user,kind); return call(user,'item',{match_id:(await call(user,'restore')).match!.id,item_id:id});
}
test('correct answers each award one item, incorrect answers award none, full inventory drops rewards and copies cap at two',async()=>{
 await active();
 for(let n=0;n<3;n++) {const s=await answer(A,true);assert.equal(s.own!.inventory.length,n+1);}
 let s=await answer(A,true);assert.equal(s.own!.inventory.length,3);
 assert.ok(Object.values(s.own!.inventory.reduce<Record<string,number>>((counts,item)=>{counts[item.kind]=(counts[item.kind]??0)+1;return counts;},{})).every(n=>n<=2));
 assert.equal((await answer(B,false)).own!.inventory.length,0);
 await db.exec('delete from private.arena_time_items');
 await give(A,'blackout');await give(A,'blackout');
 // Repeatedly fill the last slot: a third Blackout must never be awarded.
 for(let n=0;n<12;n++) {s=await answer(A,true);assert.equal(s.own!.inventory.filter(i=>i.kind==='blackout').length,2);await db.query("delete from private.arena_time_items where user_id=$1 and kind<>'blackout'",[A]);}
});
test('historical Freeze locks server submissions for exactly two seconds and keeps its recorded immunity',async()=>{
 await active();const peer=await call(B,'restore');await use(A,'freeze');
 const frozen=await call(B,'restore');const end=frozen.own!.freeze_until!;
 const html=renderToStaticMarkup(createElement(TimeQuestionPanel,{snapshot:frozen,now:Date.parse(frozen.server_now),busy:false,onAnswer:()=>{}}));
 assert.doesNotMatch(html, /<fieldset disabled|FROZEN/);
 assert.equal(Date.parse(end)-Date.parse(frozen.server_now),2000);
 assert.equal(Date.parse(frozen.own!.protected_until!)-Date.parse(end),8000);
 assert.equal(peer.question!.id,frozen.question!.id);
 await assert.rejects(answer(B,true),/Blackout active/);
 await clock(end);await answer(B,true);
 const attack=await give(A,'blackout');await assert.rejects(call(A,'item',{match_id:frozen.match!.id,item_id:attack}),/protected/);
 await clock(frozen.own!.protected_until!);await call(A,'item',{match_id:frozen.match!.id,item_id:attack});
 const dark=await call(B,'restore');assert.equal(Date.parse(dark.own!.blackout_until!)-Date.parse(dark.server_now),3000);
 await use(A,'shuffle');const overlap=await call(B,'restore');assert.equal(overlap.own!.blackout_until,dark.own!.blackout_until);
 assert.equal(overlap.own!.effect!.kind,'shuffle');
});
test('Shield blocks once within twenty seconds without granting immunity; expired Shield cannot block',async()=>{
 await active();let s=await use(B,'shield');
 assert.equal(Date.parse(s.own!.shield_until!)-Date.parse(s.server_now),20000);
 await use(A,'freeze');s=await call(B,'restore');assert.equal(s.own!.shield,false);assert.equal(s.own!.protected_until,null);assert.equal(s.own!.freeze_until,null);
 await use(A,'blackout');s=await call(B,'restore');assert.ok(s.own!.blackout_until);
 await clock(s.own!.protected_until!);s=await use(B,'shield');await clock(s.own!.shield_until!);
 assert.equal((await call(B,'restore')).own!.shield,false);
 await use(A,'freeze');assert.ok((await call(B,'restore')).own!.freeze_until);
});
test('Double Points doubles frozen question award once, consumes on wrong answers, and cannot stack',async()=>{
 await active();let s=await use(A,'double_points');const base=s.question!.base_points!;
 const extra=await give(A,'double_points');await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:extra}),/already active/);
 s=await answer(A,true);assert.equal(s.feedback!.awarded_points,2*base);assert.equal(s.own!.double_points,false);
 const next=s.question!.base_points!;s=await answer(A,true);assert.equal(s.feedback!.awarded_points,next);
 await call(A,'item',{match_id:s.match!.id,item_id:extra});s=await answer(A,false);assert.equal(s.feedback!.awarded_points,0);assert.equal(s.own!.double_points,false);
});
test('Reflect is retired and unusable; reconnects preserve authoritative overlapping effects and match expiry clears them',async()=>{
 let s=await active();await db.exec('savepoint invalid_item');await assert.rejects(give(A,'reflect'),/check constraint/);await db.exec('rollback to invalid_item; release invalid_item');
 await use(A,'blackout');s=await call(B,'restore');const until=s.own!.blackout_until;
 assert.equal((await call(B,'restore')).own!.blackout_until,until);
 await clock(s.match!.ends_at!);await db.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match!.id]);
 s=await call(B,'restore');assert.equal(s.match!.status,'completed');assert.equal(s.own!.blackout_until,null);assert.equal(s.own!.double_points,false);
});
test('boosted Item Battle still completes and awards the unchanged ranked RP delta exactly once',async()=>{
 let s=await active();await use(A,'double_points');
 for(let n=0;n<5;n++){s=await answer(A,true);await answer(B,false);}
 await clock(s.match!.ends_at!);await db.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match!.id]);
 s=await call(A,'restore');const rp=s.match!.result!.ranked;assert.ok(rp&&rp.counted);assert.equal(rp.players[A]!.after-rp.players[A]!.before,12);
 assert.deepEqual((await call(A,'restore')).match!.result,s.match!.result);
});

test('new server weights match all six obtainable items and item use never grants a replacement reward',async()=>{
 await active();
 const weights=await scalar<Record<string,number>>("select rules->'weights' as value from private.arena_time_config");
 assert.deepEqual(weights,{blackout:15,freeze:15,shield:25,shuffle:15,fifty_fifty:15,double_points:15});
 assert.equal(Object.values(weights).reduce((a,b)=>a+b,0),100);
 await use(A,'shield');assert.equal((await call(A,'restore')).own!.inventory.length,0);
});
test('two incoming attacks serialize around one Shield and duplicate item retries cannot consume it twice',async()=>{
 await active();await use(B,'shield');const id=await give(A,'freeze');const match_id=(await call(A,'restore')).match!.id;
 await call(A,'item',{match_id,item_id:id});
 await assert.rejects(call(A,'item',{match_id,item_id:id}),/already consumed/);
 await use(A,'blackout');const b=await call(B,'restore');assert.ok(b.own!.blackout_until);assert.equal(b.events!.filter(e=>e.kind==='shield_blocked').length,1);
 assert.equal(b.players.find(p=>p.user_id===A)!.items_used,2);
});
