import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { itemTypes, pickWeightedItem, timeAttackRules } from "../src/features/time-attack/rules";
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
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true);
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

async function migrate() {
 const sql=await readFile(new URL('../supabase/migrations/20261109104708_automatic_shield_attack_sync.sql',import.meta.url),'utf8');
 await db.exec(sql.replace(/^begin;$/m,'').replace(/^commit;$/m,''));
}
async function draw(kind:string,match?:string) {
 if(match)await db.query("update private.arena_time_decks set rules=jsonb_set(rules,'{weights}',jsonb_build_object($1::text,1)) where match_id=$2",[kind,match]);
 else await db.query("update private.arena_time_config set rules=jsonb_set(rules,'{weights}',jsonb_build_object($1::text,1))",[kind]);
}
async function award(user:string,kind:string,match:string) {
 await draw(kind,match);
 await db.query('select private.arena_time_award($1,$2)',[match,user]);
 return call(user,'restore');
}

test('starting Shield activates once per player, takes no slot and does not refresh on idle restores/reconnects',async()=>{
 await migrate();await draw('shield');const start=await active();
 assert.equal(start.match!.duration_seconds,210);
 const until=new Date(Date.parse(start.server_now)+20000).toISOString();
 for(const player of [A,B]) {
  const view=await call(player,'restore');assert.equal(view.own!.shield,true);
  assert.equal(Date.parse(view.own!.shield_until!),Date.parse(until));assert.equal(view.own!.inventory.length,0);
 }
 await advance(5);
 for(let n=0;n<4;n++)for(const player of [A,B])assert.equal(Date.parse((await call(player,'restore')).own!.shield_until!),Date.parse(until));
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_events where kind='item_acquired'"),2);
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_items where kind='shield' and consumed_at is not null"),2);
});

test('correct-answer Shield refreshes to 20 seconds, including a full two-slot inventory; incorrect/duplicate answers award nothing',async()=>{
 await migrate();await draw('double_points');const start=await active();
 await give(B,'fifty_fifty');assert.equal((await call(B,'restore')).own!.inventory.length,2);
 await draw('shield',start.match!.id);
 const first=await answer(B,true),until=first.own!.shield_until!;
 assert.equal(Date.parse(until)-Date.parse(first.server_now),20000);
 assert.equal(first.own!.inventory.length,2);
 await advance(5);
 const refreshed=await answer(B,true);
 assert.equal(Date.parse(refreshed.own!.shield_until!)-Date.parse(refreshed.server_now),20000);
 assert.ok(Date.parse(refreshed.own!.shield_until!)>Date.parse(until));
 const count=await scalar("select count(*)::integer as value from private.arena_time_items where kind='shield'");
 await assert.rejects(call(B,'answer',{match_id:start.match!.id,instance_id:refreshed.feedback!.id,choice_id:'replayed'}));
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_items where kind='shield'"),count);
 const wrong=await answer(B,false);
 assert.equal(wrong.own!.shield_until,refreshed.own!.shield_until);
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_items where kind='shield'"),count);
 const id=await scalar<string>("select id as value from private.arena_time_items where kind='shield' limit 1");
 await assert.rejects(call(B,'item',{match_id:start.match!.id,item_id:id}),/automatically/);
 assert.equal((await call(B,'restore')).own!.shield_until,refreshed.own!.shield_until);
});

test('Shield blocks repeated Blackout and Shuffle throughout its 20 seconds, never starts immunity, then expires exactly',async()=>{
 await migrate();await draw('double_points');const start=await active();await db.exec('delete from private.arena_time_items');
 const protectedView=await award(B,'shield',start.match!.id),until=protectedView.own!.shield_until!;
 for(const kind of ['blackout','shuffle','blackout','shuffle']) {
  const before=(await call(B,'restore')).question!.choices;
  const it=await give(A,kind);
  await call(A,'item',{match_id:start.match!.id,item_id:it});
  const victim=await call(B,'restore');
  assert.equal(victim.own!.shield,true);assert.equal(victim.own!.shield_until,until);
  assert.equal(victim.own!.blackout_until,null);assert.equal(victim.own!.protected_until,null);
  assert.deepEqual(victim.question!.choices,before);
  await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:it}),/already consumed/);
  await advance(1);
 }
 assert.equal(await scalar("select count(*)::integer as value from private.arena_time_events where kind='shield_blocked'"),4);
 await clock(new Date(Date.parse(until)-1).toISOString());await use(A,'blackout');
 assert.equal((await call(B,'restore')).own!.shield,true);
 await clock(until);await use(A,'blackout');
 const exposed=await call(B,'restore');assert.equal(exposed.own!.shield,false);
 assert.equal(Date.parse(exposed.own!.blackout_until!)-Date.parse(exposed.server_now),5500);
 const rejected=await give(A,'blackout');
 await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:rejected}),/protected; item not consumed/);
 assert.ok((await call(A,'restore')).own!.inventory.some(i=>i.id===rejected));
});

for(const kind of ['blackout','shuffle','double_points','fifty_fifty'])test(`${kind} acquisition only fills Q/E; use requires an explicit command and consumes exactly one instance`,async()=>{
 await migrate();await draw(kind);const start=await active();
 const me=await call(A,'restore'),peer=await call(B,'restore');
 assert.equal(me.own!.inventory[0]!.kind,kind);assert.equal(peer.own!.inventory[0]!.kind,kind);
 assert.equal(me.own!.blackout_until,null);assert.equal(peer.own!.blackout_until,null);
 assert.equal(me.own!.effect,null);assert.equal(peer.own!.effect,null);
 assert.equal(me.own!.double_points,false);assert.equal(me.question!.fifty_used,false);
 await award(A,kind,start.match!.id);
 const idlePeer=await call(B,'restore');
 assert.deepEqual(idlePeer.question!.choices,peer.question!.choices,'Receiving an item cannot reorder the opponent');
 assert.equal(idlePeer.own!.blackout_until,null);
 const acquired=await call(A,'restore');
 assert.equal(acquired.own!.inventory.length,2);
 assert.equal(acquired.own!.double_points,false);assert.equal(acquired.question!.fifty_used,false);
 const id=me.own!.inventory[0]!.id;
 await call(A,'item',{match_id:start.match!.id,item_id:id});
 const attacker=await call(A,'restore'),victim=await call(B,'restore');
 assert.equal(attacker.own!.inventory.length,1,'Only the explicitly activated instance is consumed');
 if(kind==='blackout')assert.equal(Date.parse(victim.own!.blackout_until!)-Date.parse(victim.server_now),5500);
 if(kind==='shuffle') {
  assert.notDeepEqual(victim.question!.choices.map(c=>c.id),peer.question!.choices.map(c=>c.id));
  assert.deepEqual([...victim.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)),[...peer.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)));
  await advance(1);const settled=await call(B,'restore');
  assert.equal(settled.own!.effect,null);assert.deepEqual(settled.question!.choices,victim.question!.choices,'Order persists after animation expires');
  assert.equal((await answer(B,true)).feedback!.correct,true);
 }
 if(kind==='double_points')assert.equal(attacker.own!.double_points,true);
 if(kind==='fifty_fifty')assert.equal(attacker.question!.choices.length,2);
 await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:id}),/already consumed/);
 assert.equal(await scalar('select count(*)::integer as value from private.arena_time_items where id=$1 and consumed_at is not null',[id]),1);
});

test('pending legacy Shields are activated in live matches and retained as history, never exposed as manual inventory',async()=>{
 await draw('double_points');const start=await active();await db.exec('delete from private.arena_time_items');
 const first=await give(A,'shield'),second=await give(A,'shield');
 await migrate();const view=await call(A,'restore');
 assert.equal(view.own!.inventory.length,0);assert.equal(view.own!.shield,true);
 assert.equal(Date.parse(view.own!.shield_until!)-Date.parse(view.server_now),20000);
 assert.equal(await scalar('select count(*)::integer as value from private.arena_time_items where id=any($1::uuid[]) and consumed_at is not null',[[first,second]]),2);
 await assert.rejects(call(A,'item',{match_id:start.match!.id,item_id:first}),/automatically/);
 await assert.rejects(give(A,'shield'),/check constraint/);
});

test('Shuffle during a question transition still changes the two visible 50/50 choices and preserves correct answer identity',async()=>{
 await migrate();await draw('shuffle');const s=await active();
 await draw('fifty_fifty',s.match!.id);
 const answered=await answer(B,true);
 const half=answered.own!.inventory.find(i=>i.kind==='fifty_fifty')!;
 await call(B,'item',{match_id:s.match!.id,item_id:half.id});const before=await call(B,'restore');
 assert.equal(before.question!.choices.length,2);
 await use(A,'shuffle');const after=await call(B,'restore');
 assert.equal(after.question!.instance_id,answered.question!.instance_id);
 assert.notDeepEqual(after.question!.choices,before.question!.choices);
 assert.deepEqual([...after.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)),[...before.question!.choices].sort((a,b)=>a.id.localeCompare(b.id)));
 assert.equal((await answer(B,true)).feedback!.correct,true);
});

test('probabilities, manual inventory cap and ranked completion remain unchanged',async()=>{
 await migrate();const start=await active();
 assert.deepEqual(await scalar("select rules->'weights' as value from private.arena_time_config"),timeAttackRules.weights);
 assert.deepEqual([...itemTypes],['blackout','shuffle','shield','double_points','fifty_fifty']);
 assert.ok(itemTypes.includes(pickWeightedItem(.5)));
 await draw('fifty_fifty',start.match!.id);
 for(let n=0;n<5;n++){await answer(A,true);await answer(B,false);}
 assert.ok((await call(A,'restore')).own!.inventory.length<=2);
 await clock(start.match!.ends_at!);await db.exec('update private.arena_time_state set last_seen=private.arena_time_now()');
 const done=await call(A,'restore');assert.equal(done.match!.status,'completed');
 assert.equal(done.match!.result!.ranked&&done.match!.result!.ranked.counted,true);
});
