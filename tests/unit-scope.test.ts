import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { setupBattleDb, A, B, C } from './helpers/battle-db';
import { validateTimeCommand } from '../src/features/time-attack/request';
import { unitScopeLabel, type UnitScope } from '../src/features/time-attack/unit-scope';
import type { TimeMode, TimeSnapshot } from '../src/features/time-attack/types';

const db = new PGlite();
const migration = new URL('../supabase/migrations/20261102112524_unit_selectable_ranked_battles.sql', import.meta.url);
const scalar = async <T>(sql: string, params: unknown[] = []) => (await db.query<{value:T}>(sql,params)).rows[0]!.value;
const clock = (stamp:string) => scalar("select set_config('fixture.unit_now',$1,false) as value",[stamp]);
const advance = (seconds:number) => scalar("select set_config('fixture.unit_now',(private.arena_time_now()+$1*interval '1 second')::text,true) as value",[seconds]);
async function call(user:string, action:string, payload:object={}) {
  await db.exec('savepoint service_call');
  try {
    await db.exec('set local role service_role');
    const result=await scalar<TimeSnapshot>('select public.arena_time_request($1,$2,$3::jsonb) as value',[user,action,JSON.stringify(payload)]);
    await db.exec('reset role; release service_call'); return result;
  } catch(error) {
    await db.exec('rollback to service_call; reset role; release service_call'); throw error;
  }
}
async function rejected(fn:()=>Promise<unknown>,pattern:RegExp) {
  await db.exec('savepoint rejected');
  try { await assert.rejects(fn(),pattern); }
  finally { await db.exec('rollback to rejected; release rejected'); }
}
async function start(mode:TimeMode, scope?:UnitScope) {
  const settings={mode,duration_seconds:180,...(scope===undefined?{}:{unit_scope:scope})};
  const first=await call(A,'matchmake',settings); const peer=await call(B,'matchmake',settings);
  assert.equal(first.match!.id,peer.match!.id);
  await call(A,'ready',{match_id:first.match!.id}); await call(B,'ready',{match_id:first.match!.id});
  await advance(3); return call(A,'restore');
}
async function answer(user:string,correct=true) {
  let s=await call(user,'restore');
  if(s.own?.answer_available_at&&Date.parse(s.own.answer_available_at)>Date.parse(s.server_now)) {
    await clock(s.own.answer_available_at); s=await call(user,'restore');
  }
  const row=await scalar<{tokens:Record<string,string>;key:string}>("select jsonb_build_object('tokens',i.choice_ids,'key',q.correct_answer) as value from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id where i.id=$1",[s.question!.instance_id]);
  await advance(0.6);
  const key=correct?row.key:Object.keys(row.tokens).find(k=>k!==row.key)!;
  return call(user,'answer',{match_id:s.match!.id,instance_id:s.question!.instance_id,choice_id:row.tokens[key]});
}
async function finish(s:TimeSnapshot) {
  await clock(s.match!.ends_at!);
  await db.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match!.id]);
  return call(A,'restore',{match_id:s.match!.id});
}
const history=()=>scalar(`select jsonb_build_object(
 'profiles',(select jsonb_agg(to_jsonb(t) order by id) from profiles t),
 'seasons',(select jsonb_agg(to_jsonb(t) order by id) from ranked_seasons t),
 'rp',(select jsonb_agg(to_jsonb(t) order by season_id,user_id) from private.ranked_players t),
 'results',(select jsonb_agg(to_jsonb(t) order by match_id) from private.ranked_results t),
 'matches',(select jsonb_agg(to_jsonb(t)-'unit_scope' order by id) from arena_time_matches t),
 'players',(select jsonb_agg(to_jsonb(t) order by match_id,user_id) from arena_time_players t),
 'decks',(select jsonb_agg(to_jsonb(t) order by match_id) from private.arena_time_decks t),
 'instances',(select jsonb_agg(to_jsonb(t) order by id) from private.arena_time_instances t),
 'questions',(select jsonb_agg(to_jsonb(t) order by id) from private.arena_time_questions t)
 ) as value`);
const protectedFunctions=()=>scalar(`select jsonb_object_agg(oid::regprocedure::text,md5(pg_get_functiondef(oid))) as value from pg_proc where oid in(
 'private.record_arena_ranked(uuid,text,uuid)'::regprocedure,'private.ranked_elo_delta(integer,integer,numeric,integer)'::regprocedure,
 'private.arena_time_finish(uuid,text,uuid)'::regprocedure,'private.arena_time_use(uuid,uuid,uuid)'::regprocedure,
 'private.arena_time_question(uuid,uuid)'::regprocedure,'private.arena_time_project(uuid,uuid)'::regprocedure,
 'private.arena_time_answer_available_at(uuid,uuid)'::regprocedure,'private.arena_time_scoring_v2(jsonb,text[])'::regprocedure,
 'private.arena_time_base_points(jsonb,text)'::regprocedure,'private.arena_time_award(uuid,uuid)'::regprocedure,
 'private.arena_time_submission_guard()'::regprocedure)`);
let oldCompleted:string,oldActive:string,preserved=false,functionsPreserved=false;
before(async()=>{
  // Synthetic local PostgreSQL only; never uses hosted credentials or copied production rows.
  await setupBattleDb(db,true,true,undefined,true,true);
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select current_setting('fixture.unit_now')::timestamptz$$;
   create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$;`);
  await clock('2096-01-10T00:00:00Z'); await db.exec('begin');
  await scalar("select private.activate_unified_ranked_test('2096-01-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  let s=await start('normal'); await answer(A); await answer(B,false); s=await finish(s); oldCompleted=s.match!.id;
  s=await start('items'); oldActive=s.match!.id; await db.exec('commit');
  const prior=JSON.stringify(await history()),functions=JSON.stringify(await protectedFunctions());
  await db.exec(await readFile(migration,'utf8'));
  preserved=prior===JSON.stringify(await history());functionsPreserved=functions===JSON.stringify(await protectedFunctions());
});
after(()=>db.close());
beforeEach(async()=>{await db.exec('begin');await clock('2096-01-10T00:04:00Z');});
afterEach(()=>db.exec('rollback'));
async function pool() {
  await call(A,'leave',{match_id:oldActive});
  await db.exec("update private.arena_time_questions set publication_status='archived'");
  for(let unit=1;unit<=4;unit++)for(let difficulty=1;difficulty<=5;difficulty++){
    const id=`UNIT-${unit}-${difficulty}`;
    await db.query(`insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,validation_status,publication_status)
     values($1,$2,'Scope fixture','Fixture',$3,30,$1,'{"A":"a","B":"b","C":"c","D":"d"}','A','Synthetic explanation','validated','published')`,[id,unit,difficulty]);
  }
}

test('migration preserves historical scores, questions, RP, seasons and protected gameplay definitions',async()=>{
  assert.ok(preserved);assert.ok(functionsPreserved);
  const legacy=await call(A,'restore',{match_id:oldCompleted});
  assert.equal(legacy.match!.unit_scope,null);assert.equal(unitScopeLabel(legacy.match!.unit_scope),'All Units');
  assert.equal((await call(A,'restore',{match_id:oldActive})).match!.unit_scope,null);
});

for(const [mode,scope] of (['normal','items'] as const).flatMap(mode=>(['all',1,2,3,4] as const).map(scope=>[mode,scope] as const))) {
  test(`${mode}/${scope}: shared eligible deck, frozen V2 awards, ranked completion and scope-preserving rematch`,async()=>{
    await pool(); let s=await start(mode,scope);const id=s.match!.id;
    assert.equal(s.match!.unit_scope,scope==='all'?null:scope);
    assert.equal((await call(B,'restore')).match!.unit_scope,s.match!.unit_scope);
    const deck=await scalar<{ids:string[];points:Record<string,number>}>("select jsonb_build_object('ids',question_ids,'points',rules->'question_points') as value from private.arena_time_decks where match_id=$1",[id]);
    assert.equal(deck.ids.length,scope==='all'?20:5);
    assert.equal(await scalar('select count(*)::integer as value from private.arena_time_questions where id=any($1::text[]) and (publication_status<>\'published\' or validation_status<>\'validated\' or review_hold is not null)',[deck.ids]),0);
    const units=await scalar<number[]>('select array_agg(distinct unit order by unit) as value from private.arena_time_questions where id=any($1::text[])',[deck.ids]);
    assert.deepEqual(units,scope==='all'?[1,2,3,4]:[scope]);
    assert.equal(s.scoring_version,2);
    assert.ok(!JSON.stringify(s).includes('correct_answer'));
    let total=0;
    for(let i=0;i<5;i++){
      const peer=await call(B,'restore');assert.equal(s.question!.id,peer.question!.id);
      assert.notEqual(s.question!.choices[0]!.id,peer.question!.choices[0]!.id);
      const points=deck.points[s.question!.id]!;assert.equal(s.question!.base_points,points);
      total+=points;s=await answer(A);assert.equal(s.feedback!.awarded_points,points);
      const wrong=await answer(B,false);assert.equal(wrong.feedback!.awarded_points,0);
      assert.equal(Date.parse(wrong.own!.answer_available_at!)-Date.parse(wrong.server_now),2500);
    }
    s=await finish(s);const ranked=s.match!.result!.ranked;
    assert.ok(ranked&&ranked.counted);assert.equal(s.match!.result!.players.find(p=>p.user_id===A)!.score,total);
    if(ranked){const a=ranked.players[A]!,b=ranked.players[B]!;assert.equal(a.after,a.before+await scalar<number>('select private.ranked_elo_delta($1,$2,1,24) as value',[a.before,b.before]));}
    const prior=JSON.stringify(s.match!.result);
    await call(A,'rematch',{match_id:id,decision:'request'});
    const again=await call(B,'rematch',{match_id:id,decision:'accept'});
    assert.notEqual(again.match!.id,id);assert.equal(again.match!.mode,mode);assert.equal(again.match!.unit_scope,scope==='all'?null:scope);
    assert.equal(again.scoring_version,2);
    const rematchUnits=await scalar<number[]>('select array_agg(distinct q.unit order by q.unit) as value from private.arena_time_decks d join private.arena_time_questions q on q.id=any(d.question_ids) where d.match_id=$1',[again.match!.id]);
    assert.deepEqual(rematchUnits,units);
    assert.equal(JSON.stringify((await call(A,'restore',{match_id:id})).match!.result),prior);
  });
}

test('queue isolates mode, unit scope (including all versus one), and duration',async()=>{
  await pool();
  for(const [one,two] of [
    [{mode:'normal',unit_scope:1,duration_seconds:180},{mode:'normal',unit_scope:2,duration_seconds:180}],
    [{mode:'normal',unit_scope:3,duration_seconds:180},{mode:'items',unit_scope:3,duration_seconds:180}],
    [{mode:'normal',unit_scope:'all',duration_seconds:180},{mode:'normal',unit_scope:1,duration_seconds:180}],
    [{mode:'items',unit_scope:4,duration_seconds:180},{mode:'items',unit_scope:4,duration_seconds:300}],
  ]){
    const a=await call(A,'matchmake',one),b=await call(B,'matchmake',two),c=await call(C,'matchmake',one);
    assert.notEqual(a.match!.id,b.match!.id);assert.equal(c.match!.id,a.match!.id);
    assert.equal((await call(B,'restore')).match!.status,'waiting');
    await call(A,'leave',{match_id:a.match!.id});await call(B,'cancel',{match_id:b.match!.id});
  }
});

test('absent scope and explicit all join the same queue; current scope cannot be changed by matchmaking again',async()=>{
  await pool();const a=await call(A,'matchmake',{mode:'normal',duration_seconds:180});
  const b=await call(B,'matchmake',{mode:'normal',duration_seconds:180,unit_scope:'all'});
  assert.equal(a.match!.id,b.match!.id);assert.equal(b.match!.unit_scope,null);
  const same=await call(A,'matchmake',{mode:'items',duration_seconds:300,unit_scope:4});
  assert.equal(same.match!.id,a.match!.id);assert.equal(same.match!.unit_scope,null);assert.equal(same.match!.mode,'normal');
});

test('rematching a completed pre-migration match defaults to All Units without rewriting its result',async()=>{
  await pool();
  const prior=await scalar('select result as value from arena_time_matches where id=$1',[oldCompleted]);
  await call(A,'rematch',{match_id:oldCompleted,decision:'request'});
  const next=await call(B,'rematch',{match_id:oldCompleted,decision:'accept'});
  assert.notEqual(next.match!.id,oldCompleted);
  assert.equal(next.match!.mode,'normal');assert.equal(next.match!.unit_scope,null);assert.equal(next.scoring_version,2);
  assert.equal(await scalar('select cardinality(question_ids) as value from private.arena_time_decks where match_id=$1',[next.match!.id]),20);
  assert.deepEqual(await scalar('select result as value from arena_time_matches where id=$1',[oldCompleted]),prior);
});

test('insufficient eligible pool never falls back, never creates a queue and rejects rematch acceptance atomically',async()=>{
  await pool();
  await db.exec("update private.arena_time_questions set publication_status='draft' where unit=4 and difficulty>=4");
  for(const mode of ['normal','items'])await rejected(()=>call(A,'matchmake',{mode,duration_seconds:180,unit_scope:4}),/Not enough eligible questions/);
  assert.equal(await scalar('select count(*)::integer as value from arena_time_players where is_current'),0);
  // Other units may still be chosen explicitly; they are not a fallback.
  let s=await start('items',2);for(let i=0;i<5;i++){s=await answer(A);await answer(B,false);}s=await finish(s);
  const original=JSON.stringify(s.match!.result);
  await db.exec("update private.arena_time_questions set publication_status='archived' where unit=2");
  await call(A,'rematch',{match_id:s.match!.id,decision:'request'});
  await rejected(()=>call(B,'rematch',{match_id:s.match!.id,decision:'accept'}),/Not enough eligible questions/);
  assert.equal(JSON.stringify((await call(A,'restore',{match_id:s.match!.id})).match!.result),original);
  assert.equal(await scalar('select count(*)::integer as value from arena_time_players where is_current'),0);
});

test('client and SQL reject invalid scopes and scope injection on other actions; database scope is immutable',async()=>{
  await pool();
  for(const unit_scope of [null,'1','ALL',0,11,1.5,true,[],{}]){
    assert.throws(()=>validateTimeCommand({action:'matchmake',mode:'normal',duration_seconds:180,unit_scope}));
    await rejected(()=>call(A,'matchmake',{mode:'normal',duration_seconds:180,unit_scope}),/Invalid unit scope/);
  }
  const s=await start('items',1);const id=s.match!.id;
  for(const action of ['restore','ready','answer','item','rematch','cancel','leave'])
    await rejected(()=>call(A,action,{match_id:id,unit_scope:2}),/Unit scope is only accepted|Unexpected answer fields/);
  assert.throws(()=>validateTimeCommand({action:'ready',match_id:id,unit_scope:2}),/Unexpected/);
  await rejected(()=>db.query('update arena_time_matches set unit_scope=2 where id=$1',[id]),/Match unit scope is frozen/);
  await rejected(()=>db.query('update arena_time_matches set unit_scope=null where id=$1',[id]),/Match unit scope is frozen/);
  assert.equal((await call(A,'restore')).match!.unit_scope,1);
  const token=s.question!.choices[0]!.id;
  await rejected(()=>call(A,'answer',{match_id:id,instance_id:s.question!.instance_id,choice_id:token}),/Question just opened/);
});

test('held, rejected, draft and archived questions never enter scoped decks',async()=>{
  await pool();
  for(const status of ['draft','archived'])await db.query("insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,publication_status) values($1,1,'Fixture','Fixture',1,30,$1,'{\"A\":\"a\",\"B\":\"b\",\"C\":\"c\",\"D\":\"d\"}','A','Synthetic',$2)",['EXCLUDED-'+status,status]);
  await db.exec("update private.arena_time_questions set validation_status='rejected',publication_status='draft' where id='UNIT-1-5'");
  const s=await start('normal',1);
  assert.equal(await scalar('select cardinality(question_ids) as value from private.arena_time_decks where match_id=$1',[s.match!.id]),4);
});
