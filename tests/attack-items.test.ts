import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B } from "./helpers/battle-db";
import { rankedBattleSettings } from "../src/features/time-attack/rules";
import { type UnitScope } from "../src/features/time-attack/unit-scope";
import type { TimeSnapshot } from "../src/features/time-attack/types";

const db = new PGlite();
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
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true);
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
 const id = await give(user, kind);
 const s = await call(user, 'restore');
 return call(user, 'item', {match_id:s.match!.id, item_id:id});
}
for (const [kind, field, seconds] of [['blackout','blackout_until',5.5],['freeze','freeze_until',4]] as const) {
 test(`${kind}: authoritative ${seconds}s deadline survives restores, overlap and question transitions`,async()=>{
  const start=await active();await db.exec('delete from private.arena_time_items');
  // The victim's answer commits first; the attack must apply to their next question.
  const next=await answer(B,true);
  await use(A,kind);
  const victim=await call(B,'restore'),until=victim.own![field]!;
  assert.equal(victim.question!.instance_id,next.question!.instance_id);
  assert.equal(Date.parse(until)-Date.parse(victim.server_now),seconds*1000);
  assert.equal(Date.parse(victim.own!.protected_until!)-Date.parse(until),8000);
  assert.equal(victim.match!.ends_at,start.match!.ends_at);
  await use(A,'shuffle');
  assert.equal((await call(B,'restore')).own![field],until,'Shuffle must not overwrite disabling state');
  await advance(seconds-0.001);
  const restored=await call(B,'restore');
  assert.equal(restored.own![field],until,'Reconnect cannot restart or drop an effect');
  const token=await scalar<string>("select choice_ids->>'A' as value from private.arena_time_instances where id=$1",[next.question!.instance_id]);
  const payload={match_id:start.match!.id,instance_id:next.question!.instance_id,choice_id:token};
  await assert.rejects(call(B,'answer',payload),/Blackout active/);
  const retry=await give(A,kind);
  await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:retry}),/protected; item not consumed/);
  assert.ok((await call(A,'restore')).own!.inventory.some(i=>i.id===retry));
  await clock(until);
  const submitted=await call(B,'answer',payload);
  assert.equal(submitted.feedback!.correct,true,'Submission resumes exactly at expiry');
  assert.notEqual(submitted.question!.instance_id,next.question!.instance_id);
  assert.equal(submitted.own![field],until);
  await advance(7.999);
  await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:retry}),/protected/);
  await advance(0.001);
  await call(A,'item',{match_id:start.match!.id,item_id:retry});
 });
 test(`${kind}: attack first serializes against a transitioning answer; Shield consumes once and grants no immunity`,async()=>{
  const s=await active();await db.exec('delete from private.arena_time_items');
  await use(B,'shield');
  const first=await give(A,kind),twin=await give(A,kind);
  await call(A,'item',{match_id:s.match!.id,item_id:first});
  const blocked=await call(B,'restore');
  assert.equal(blocked.own!.shield,false);
  assert.equal(blocked.own![field],null);
  assert.equal(blocked.own!.protected_until,null);
  assert.equal(blocked.events!.filter(e=>e.kind==='shield_blocked').length,1);
  await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:first}),/already consumed/);
  assert.deepEqual((await call(A,'restore')).own!.inventory.map(i=>i.id),[twin]);
  await advance(0.001);
  await call(A,'item',{match_id:s.match!.id,item_id:twin});
  await assert.rejects(answer(B,true),/Blackout active/);
  assert.equal((await call(B,'restore')).question!.instance_id,blocked.question!.instance_id);
  assert.equal(await scalar('select count(*)::integer as value from private.arena_time_items where user_id=$1 and consumed_at is not null',[A]),2);
 });
}

test('Shuffle always changes visible order, even identical draws or hidden-only permutations, preserving option IDs and correctness',async()=>{
 const s=await active();await db.exec('delete from private.arena_time_items');
 await call(B,'restore');
 // Find reproducible identity and hidden-only permutations from PostgreSQL's PRNG.
 const seeds=await scalar<number[]>(`select array_agg(seed order by seed) as value from (
  select n/100.0 as seed from generate_series(-99,99)n
 )x`);
 for (const fifty of [false,true]) {
  if(fifty) await use(B,'fifty_fifty');
  let identicalSeed:number|undefined;
  let hiddenSeed:number|undefined;
  const eliminated=await scalar<string[]>('select eliminated as value from private.arena_time_instances where match_id=$1 and user_id=$2 and submitted_at is null',[s.match!.id,B]);
  for(const seed of seeds) {
   await db.query('select setseed($1)',[seed]);
   const order=await scalar<string[]>("select array_agg(key order by random()) as value from unnest(array['A','B','C','D'])key");
   if(order.join('')==='ABCD')identicalSeed=seed;
   if(order.join('')!=='ABCD' && order.filter(k=>!eliminated.includes(k)).join('')===['A','B','C','D'].filter(k=>!eliminated.includes(k)).join(''))hiddenSeed=seed;
  }
  assert.notEqual(identicalSeed,undefined);
  if(fifty)assert.notEqual(hiddenSeed,undefined);
  for(const seed of [identicalSeed,...(fifty?[hiddenSeed]:[]),0.62]) {
   const before=await call(B,'restore');
   await db.query("update private.arena_time_instances set choice_order=array['A','B','C','D'] where id=$1",[before.question!.instance_id]);
   const initial=await call(B,'restore');
   const attack=await give(A,'shuffle');
   await db.query('select setseed($1)',[seed]);
   await call(A,'item',{match_id:s.match!.id,item_id:attack});
   const after=await call(B,'restore');
   assert.notDeepEqual(after.question!.choices.map(c=>c.id),initial.question!.choices.map(c=>c.id));
   assert.deepEqual([...after.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)),[...initial.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)));
   assert.equal(after.question!.instance_id,initial.question!.instance_id);
   assert.equal(after.question!.text,initial.question!.text);
   await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:attack}),/already consumed/);
  }
 }
 const result=await answer(B,true);
 assert.equal(result.feedback!.correct,true);
 assert.ok(result.feedback!.awarded_points!>0);
 // Shuffle immediately after submission targets the new server question.
 await use(A,'shuffle');
 const next=await call(B,'restore');
 assert.equal(next.own!.effect!.question_instance_id,result.question!.instance_id);
});

test('match expiration clears disabling state and rejects new attacks without another consumption',async()=>{
 const s=await active();await db.exec('delete from private.arena_time_items');
 await clock(new Date(Date.parse(s.match!.ends_at!)-1000).toISOString());
 // Keep this synthetic match connected until the deadline.
 await db.query('update private.arena_time_state set last_seen=private.arena_time_now()');
 await use(A,'blackout');
 assert.equal((await call(B,'restore')).own!.blackout_until,s.match!.ends_at);
 const pending=await give(A,'freeze');
 await clock(s.match!.ends_at!);
 const done=await call(B,'restore');
 assert.equal(done.match!.status,'completed');
 assert.equal(done.own!.blackout_until,null);
 assert.equal(done.own!.freeze_until,null);
 const rejected=await call(A,'item',{match_id:s.match!.id,item_id:pending});
 assert.ok(rejected.rejection);
 assert.equal(await scalar('select consumed_at as value from private.arena_time_items where id=$1',[pending]),null);
});
