import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { itemTypes, pickWeightedItem, timeAttackRules } from "../src/features/time-attack/rules";
import { sessionId } from "./helpers/battle-db";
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

async function migrate(name: string) {
 const sql=await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8');
 // Each test owns its disposable outer transaction; preserve rollback isolation.
 await db.exec(sql.replace(/^begin;$/m,'').replace(/^commit;$/m,''));
}
const retire=()=>migrate('20261109094305_retire_freeze.sql');
const openRegistration=()=>migrate('20261109094317_public_google_registration.sql');
async function asUser<T>(id:string,fn:()=>Promise<T>,claims:object={}) {
 await db.exec('savepoint user_call;set local role authenticated');
 await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id,session_id:sessionId(id),amr:[{method:'oauth'}],...claims})]);
 try {const result=await fn();await db.exec('reset role;release user_call');return result;}
 catch(error){await db.exec('rollback to user_call;reset role;release user_call');throw error;}
}
const freshUser='55555555-5555-4555-8555-555555555555';
async function newGoogleUser() {
 const email='new-player@public.example';
 await db.query("insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",[freshUser,email]);
 await db.query("insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",[freshUser,JSON.stringify({email,email_verified:true})]);
 await db.query('insert into auth.sessions values($1,$2)',[sessionId(freshUser),freshUser]);
}

test('Freeze retirement preserves inventory/history, publishes revisions, clears old effects and rejects activation',async()=>{
 const s=await active();await db.exec('delete from private.arena_time_items');
 const frozen=await give(A,'freeze');
 await db.query("update private.arena_time_state set freeze_until=private.arena_time_now()+interval '4 seconds',protected_until=private.arena_time_now()+interval '12 seconds' where user_id=$1",[B]);
 await db.query("update private.arena_time_state set freeze_until=private.arena_time_now()-interval '20 seconds',blackout_until=private.arena_time_now()+interval '5.5 seconds',protected_until=private.arena_time_now()+interval '13.5 seconds' where user_id=$1",[A]);
 const count=await scalar('select count(*)::integer as value from private.arena_time_items');
 const oldRevision=s.match!.revision;
 await retire();
 assert.equal(await scalar('select count(*)::integer as value from private.arena_time_items'),count);
 assert.equal(await scalar('select retired_at is not null as value from private.arena_time_items where id=$1',[frozen]),true);
 await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:frozen}),/Freeze is retired/);
 assert.equal(await scalar('select consumed_at as value from private.arena_time_items where id=$1',[frozen]),null);
 const view=await call(B,'restore');
 assert.equal(view.own!.freeze_until,null);assert.equal(view.own!.protected_until,null);
 assert.ok(view.match!.revision>oldRevision);
 const attacker=await call(A,'restore');
 assert.equal(attacker.own!.inventory.length,0);
 assert.equal(Date.parse(attacker.own!.blackout_until!)-Date.parse(attacker.server_now),5500);
 assert.equal(Date.parse(attacker.own!.protected_until!)-Date.parse(attacker.server_now),13500);
 await assert.rejects(give(A,'freeze'),/check constraint/);
});

test('five-item distribution normalizes to 100%, including legacy weights; start rewards and correct-answer rewards stay bounded',async()=>{
 await retire();
 const expected=['blackout','shuffle','shield','double_points','fifty_fifty'];
 assert.deepEqual([...itemTypes],expected);
 let total=0;
 for(const kind of itemTypes)total+=timeAttackRules.weights[kind]/85;
 assert.ok(Math.abs(total-1)<1e-12);
 for(let n=0;n<300;n++) {
  assert.ok(expected.includes(pickWeightedItem((n+.5)/300)));
  const kind=await scalar<string>("select private.arena_time_pick($1::jsonb) as value",[JSON.stringify({weights:{...timeAttackRules.weights,freeze:100000}})]);
  assert.ok(expected.includes(kind));
 }
 const s=await active();
 for(const user of [A,B])for(let n=0;n<3;n++) {
  const restored=await call(user,'restore');assert.equal(restored.own!.inventory.length,1);
  assert.ok(expected.includes(restored.own!.inventory[0]!.kind));
 }
 const reward=await answer(A,true);assert.equal(reward.own!.inventory.length,2);
 assert.equal((await answer(A,true)).own!.inventory.length,2);
 assert.equal((await answer(B,false)).own!.inventory.length,1);
 assert.equal(s.match!.duration_seconds,210);
 assert.deepEqual(await scalar("select rules->'weights' as value from private.arena_time_config"),timeAttackRules.weights);
});

test('remaining items preserve Blackout 5.5s, Shield, Shuffle, Double Points, consumption and ranked completion',async()=>{
 await retire();const s=await active();await db.exec('delete from private.arena_time_items');
 await use(B,'shield');await use(A,'blackout');
 assert.equal((await call(B,'restore')).own!.blackout_until,null);
 await use(A,'blackout');let victim=await call(B,'restore');
 assert.equal(Date.parse(victim.own!.blackout_until!)-Date.parse(victim.server_now),5500);
 await assert.rejects(answer(B,true),/Blackout active/);
 await clock(victim.own!.blackout_until!);
 const before=victim.question!.choices.map(c=>c.id);
 const shuffle=await give(A,'shuffle');await call(A,'item',{match_id:s.match!.id,item_id:shuffle});
 victim=await call(B,'restore');assert.notDeepEqual(victim.question!.choices.map(c=>c.id),before);
 await assert.rejects(call(A,'item',{match_id:s.match!.id,item_id:shuffle}),/already consumed/);
 await use(A,'fifty_fifty');assert.equal((await call(A,'restore')).question!.choices.length,2);
 await use(A,'double_points');const boosted=await answer(A,true);
 assert.equal(await scalar('select points_multiplier as value from private.arena_time_instances where id=$1',[boosted.feedback!.id]),2);
 for(let n=0;n<4;n++)await answer(A,true);
 for(let n=0;n<5;n++)await answer(B,false);
 await clock(s.match!.ends_at!);await db.exec('update private.arena_time_state set last_seen=private.arena_time_now()');
 const done=await call(A,'restore');assert.equal(done.match!.status,'completed');
 assert.equal(done.match!.result!.ranked&&done.match!.result!.ranked.counted,true);
});

test('new verified Google account creates its own profile, onboards and joins an existing ranked room; existing users still qualify',async()=>{
 await retire();await openRegistration();await newGoogleUser();
 assert.equal(await asUser(freshUser,()=>scalar('select public.is_approved_student() as value')),true);
 const profile=await asUser(freshUser,()=>scalar<{id:string;role:string}>("select to_jsonb(p) as value from public.ensure_profile()p"));
 assert.equal(profile.id,freshUser);assert.equal(profile.role,'student');
 await asUser(freshUser,()=>db.query("select public.complete_onboarding('Public Player','New_Player')"));
 const room=await call(A,'matchmake',settings());
 const joined=await call(freshUser,'matchmake',settings());
 assert.equal(joined.match!.id,room.match!.id);assert.equal(joined.match!.status,'ready');
 for(const user of [A,B])assert.equal(await asUser(user,()=>scalar('select public.is_approved_student() as value')),true);
 await call(A,'ready',{match_id:room.match!.id});
 const countdown=await call(freshUser,'ready',{match_id:room.match!.id});await clock(countdown.match!.started_at!);
 const playing=await call(freshUser,'restore');assert.equal(playing.match!.status,'active');
 assert.equal(playing.own!.inventory.length,1);assert.ok(playing.question);
});

test('public registration preserves session verification, private profile RLS and administrator authorization',async()=>{
 await db.query("update public.profiles set role='admin' where id=$1",[B]);
 const policies=await scalar("select md5(string_agg(policyname||coalesce(qual,'')||coalesce(with_check,''),',' order by tablename,policyname)) as value from pg_policies where schemaname='public' and tablename in('profiles','arena_time_matches','arena_time_players','ranked_seasons')");
 await openRegistration();await newGoogleUser();
 assert.equal(await scalar("select md5(string_agg(policyname||coalesce(qual,'')||coalesce(with_check,''),',' order by tablename,policyname)) as value from pg_policies where schemaname='public' and tablename in('profiles','arena_time_matches','arena_time_players','ranked_seasons')"),policies);
 assert.equal(await scalar('select role as value from public.profiles where id=$1',[B]),'admin');
 await asUser(B,()=>db.query('select public.ranked_admin_board()'));
 await db.query("update auth.users set raw_user_meta_data='{\"role\":\"admin\",\"approved\":true}' where id=$1",[freshUser]);
 await asUser(freshUser,()=>db.query('select public.ensure_profile()'));
 await asUser(freshUser,()=>db.query("select public.complete_onboarding('Public Player','New_Player')"));
 const ids=await asUser(freshUser,()=>db.query<{id:string}>('select id from public.profiles'));
 assert.deepEqual(ids.rows.map(p=>p.id),[freshUser]);
 await assert.rejects(asUser(freshUser,()=>db.query("update public.profiles set role='admin' where id=$1",[freshUser])),/permission denied/);
 for(const sql of ['select public.ranked_admin_board()',"select public.ranked_configure(1,1,1,false,'test')",'select public.ranked_export(null)'])
  await assert.rejects(asUser(freshUser,()=>db.query(sql)),/administrator required/);
 await assert.rejects(asUser(freshUser,()=>db.query('select * from private.arena_time_items')),/permission denied/);
 assert.equal(await scalar('select role as value from public.profiles where id=$1',[freshUser]),'student');
 await assert.rejects(asUser(freshUser,()=>db.query("select public.arena_time_request($1,'restore','{}')",[A])),/permission denied/);
 assert.equal(await asUser(freshUser,()=>scalar('select public.is_approved_student() as value'),{session_id:'00000000-0000-4000-8000-000000000000'}),false);
 assert.equal(await asUser(freshUser,()=>scalar('select public.is_approved_student() as value'),{amr:[{method:'password'}]}),false);
 for(const mutation of ["email_confirmed_at=null","banned_until=now()+interval '1 day'","deleted_at=now()","raw_app_meta_data='{\"provider\":\"email\"}'"]) {
  await db.exec('savepoint invalid_identity');
  await db.query('update auth.users set '+mutation+' where id=$1',[freshUser]);
  assert.equal(await asUser(freshUser,()=>scalar('select public.is_approved_student() as value')),false);
  await db.exec('rollback to invalid_identity;release invalid_identity');
 }
 await db.query("update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','false') where user_id=$1",[freshUser]);
 assert.equal(await asUser(freshUser,()=>scalar('select public.is_approved_student() as value')),false);
});
