import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, after, beforeEach, afterEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { A, B, C, OUT, sessionId, setupBattleDb } from "./helpers/battle-db";
import { deriveLevel, levelProgress, xpForLevel, type PlayerProgression } from "../src/features/progression/rules";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import type { AdminSeasonBoard, SeasonBoard } from "../src/features/seasons/types";

const db = new PGlite();
const testSeason = "2097-05-01";
const june = "2097-06-01";
const july = "2097-07-01";
const august = "2097-08-01";
const september = "2097-09-01";
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) =>
  scalar("select set_config('fixture.season_rewards_now',$1,false) as value", [stamp]);
const sync = () => scalar<string>("select private.sync_ranked_seasons()::text as value");
const reason = "Verified isolated fixture standings";

async function asUser<T>(user: string, call: () => Promise<T>) {
  await db.exec("savepoint season_rewards_auth");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: user, session_id: sessionId(user), amr: [{method:"oauth"}] }),
    ]);
    await db.exec("set local role authenticated");
    const result = await call();
    await db.exec("reset role; release season_rewards_auth");
    return result;
  } catch(error) {
    await db.exec("rollback to season_rewards_auth; release season_rewards_auth");
    throw error;
  }
}
const declareOfficial = (season: string,user=C) => asUser(user,()=>scalar(
  "select ranked_declare_official($1,$2) as value",[season,reason],
));
const confirm = (season: string,user=C) => asUser(user,()=>scalar(
  "select ranked_confirm_season_awards($1,$2) as value",[season,reason],
));
const progression = (target: string,viewer=target) => asUser(viewer,()=>scalar<PlayerProgression>(
  "select get_player_progression($1) as value",[target],
));
const awards = async (user: string) =>
  (await db.query<{ achievement_id: string }>(
    "select achievement_id from user_achievements where user_id=$1 order by achievement_id",[user],
  )).rows.map(row=>row.achievement_id);
const seasonBoard = (user: string,season: string) => asUser(user,()=>scalar<SeasonBoard>(
  "select ranked_board($1) as value",[season],
));

async function seedSeason(season: string, adminMatches=9) {
  await db.query(`insert into private.ranked_players(season_id,user_id,rp,wins,losses,draws,matches,first_ranked_at)
    values($1,$2,1160,8,1,1,10,private.ranked_clock()),
     ($1,$3,1080,5,3,2,10,private.ranked_clock()),
     ($1,$4,1050,3,$6-3,0,$6,private.ranked_clock()),
     ($1,$5,1000,3,7,0,10,private.ranked_clock())`,[season,A,B,C,OUT,adminMatches]);
  // A compact fixture of verified opponents. The seasonal aggregate above is
  // intentionally seeded for the minimum-match and placement boundary tests.
  for(const [a,b] of [[A,B],[A,C],[A,OUT],[B,OUT],[B,C]]) {
    const match=await scalar<string>(`insert into public.arena_time_matches(mode,duration_seconds,status,finalized_at)
      values('items',210,'completed',private.ranked_clock()) returning id as value`);
    await db.query(`insert into private.ranked_results(match_id,season_id,player_a,player_b,completed_at,kst_day,counted,reason,payload,mode)
      values($1,$2,least($3::uuid,$4::uuid),greatest($3::uuid,$4::uuid),private.ranked_clock(),
      (private.ranked_clock() at time zone 'Asia/Seoul')::date,true,'ranked','{}','items')`,[match,season,a,b]);
  }
}

const startMonth = async (month: string) => {
  await clock(`${month}T00:00:00+09:00`);
  await sync();
};

before(async () => {
  await setupBattleDb(db,true,true,undefined,true,true,true,true,true,true,true,true,true,true,true,true);
  await db.exec(`
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
      as $$select current_setting('fixture.season_rewards_now')::timestamptz$$;
    create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
      as $$select private.ranked_clock()$$;
  `);
  await clock("2097-05-15T12:00:00+09:00");
  for(const filename of [
    "20261124142105_ranked_competitive_integrity.sql",
    "20261124144623_ranked_season_attribution.sql",
    "20261124150111_ranked_achievement_collection.sql",
    "20261124160719_lifetime_levels_season_rewards.sql",
  ]) await db.exec(await readFile(new URL(`../supabase/migrations/${filename}`,import.meta.url),"utf8"));
  await db.exec("select private.activate_unified_ranked_test('2097-05-01','RESET CURRENT TEST SEASON TO ZERO')");
  await db.query("update profiles set role='admin' where id=$1",[C]);
});
after(()=>db.close());
beforeEach(()=>db.exec("begin"));
afterEach(()=>db.exec("rollback"));

test("uncapped lifetime thresholds agree in TypeScript and PostgreSQL at every boundary sampled", async () => {
  assert.deepEqual([1,2,3,4,5,6,7].map(xpForLevel),[0,200,500,900,1400,2000,2700]);
  for (const level of [1,2,3,4,5,6,7,10,50,1000,6553]) {
    const boundary=xpForLevel(level);
    for(const xp of [boundary-1,boundary,boundary+1].filter(xp=>xp>=0)) {
      const expected=xp<boundary ? level-1 : level;
      assert.equal(deriveLevel(xp),expected);
      assert.equal(await scalar("select private.battle_level($1) as value",[xp]),expected);
    }
  }
  assert.equal(deriveLevel(2147483647),await scalar("select private.battle_level(2147483647) as value"));
  assert.deepEqual(levelProgress(2699),{level:6,totalXp:2699,nextThreshold:2700,earned:699,required:700,remaining:1});
  const upper=deriveLevel(Number.MAX_SAFE_INTEGER);
  assert.ok(xpForLevel(upper)<=Number.MAX_SAFE_INTEGER);
  assert.ok(xpForLevel(upper+1)>Number.MAX_SAFE_INTEGER);
});

test("only a predeclared official season awards after finalized confirmation, independently of Extra Credit", async () => {
  await assert.rejects(declareOfficial(testSeason),/upcoming unstarted/);
  await assert.rejects(declareOfficial(june,B),/administrator required/);
  await assert.rejects(declareOfficial(july),/upcoming unstarted/);
  await declareOfficial(june);
  await declareOfficial(june);
  const config=await asUser(C,()=>scalar<AdminSeasonBoard>("select ranked_admin_board() as value"));
  assert.deepEqual(config.official_rewards,{
    next_season_id:june,next_declared:true,is_official:false,confirmed_at:null,
  });
  await seedSeason(testSeason);
  await db.query("update private.ranked_policy set top_places=1,teacher_approved=false");
  await startMonth(june);
  await assert.rejects(confirm(testSeason),/Finalized official non-test/);
  await seedSeason(june);
  await assert.rejects(confirm(june),/Finalized official non-test/);
  assert.deepEqual(await awards(A),[]);
  await startMonth(july);
  const frozen=await seasonBoard(A,june);
  assert.ok(frozen.season.finalized_at);
  assert.deepEqual(await awards(A),[]);
  await assert.rejects(confirm(june,B),/administrator required/);
  await confirm(june);
  const after=await progression(A);
  assert.deepEqual(await awards(A),["season_champion","season_finisher","season_podium"]);
  assert.deepEqual(await awards(B),["season_finisher","season_podium"]);
  assert.deepEqual(await awards(C),[]);
  assert.deepEqual(await awards(OUT),["season_finisher"]);
  assert.equal(after.progress?.hall_of_fame?.value,1);
  assert.equal(frozen.entries.find(p=>p.user_id===B)?.provisional_eligible,false);
  assert.equal(await scalar("select count(*)::int as value from private.ranked_reviews"),0);
  assert.equal(await scalar("select count(*)::int as value from private.official_season_results"),3);

  await sync();
  await confirm(june);
  assert.deepEqual(await progression(A),after);
  assert.deepEqual(await seasonBoard(A,june),frozen);
  for(const action of ["official_season_declared","official_season_rewards_confirmed"]) {
    assert.equal(await scalar("select count(*)::int as value from private.ranked_audit where season_id=$1 and action=$2",[june,action]),1);
  }
  // The original approval gate and manual award process still apply.
  await assert.rejects(asUser(C,()=>scalar("select ranked_review($1,$2,'approved',$3) as value",[june,A,reason])),/Approved criteria/);
  await asUser(C,()=>scalar("select ranked_approve_policy($1,true,$2) as value",[june,reason]));
  await asUser(C,()=>scalar("select ranked_review($1,$2,'approved',$3) as value",[june,A,reason]));
  assert.equal((await seasonBoard(A,june)).your_position?.reward_status,"approved");
  await asUser(A,()=>scalar("select equip_profile_title('season_champion') as value"));
  await asUser(C,()=>scalar("select ranked_integrity_review($1,$2,true,$3) as value",[june,A,reason]));
  assert.equal((await seasonBoard(A,june)).your_position?.reward_status,"rejected");
  await confirm(june);
  assert.deepEqual(await awards(A),["season_champion","season_finisher","season_podium"]);
  assert.equal((await progression(A)).equipped_title_id,"season_champion");
});

test("confirmed integrity findings exclude their original place and no administrator confirms their own season awards", async () => {
  await declareOfficial(june);
  await startMonth(june);
  await seedSeason(june,10);
  await asUser(C,()=>scalar("select ranked_integrity_review($1,$2,true,$3) as value",[june,A,reason]));
  await startMonth(july);
  await assert.rejects(confirm(june),/Another administrator/);
  // An independently authorized, non-qualifying reviewer completes review.
  // OUT's profile is eligible so do not use it as the reviewer; first record a
  // fixture finding from C through the normal integrity path.
  await asUser(C,()=>scalar("select ranked_integrity_review($1,$2,true,$3) as value",[june,OUT,reason]));
  await db.query("update profiles set role='admin' where id=$1",[OUT]);
  await confirm(june,OUT);
  assert.deepEqual(await awards(A),[]);
  assert.deepEqual(await awards(B),["season_finisher","season_podium"]);
  assert.deepEqual(await awards(C),["season_finisher","season_podium"]);
  assert.deepEqual(await awards(OUT),[]);
  assert.equal(await scalar("select count(*)::int as value from private.official_season_results where rank=1"),0);
});

test("three distinct confirmed championships unlock Hall of Fame and preserve career and historical data", async () => {
  await db.query("insert into user_achievements(user_id,achievement_id) values($1,'rival')",[A]);
  await db.query("update profiles set total_xp=2700,wins=17,losses=3,current_streak=2,best_streak=4,equipped_title_id='rival' where id=$1",[A]);
  await seedSeason(testSeason);
  await declareOfficial(june);
  await startMonth(june);
  // Model an older snapshot lacking a historical draw count.
  await db.query("update private.ranked_snapshots set standing=standing-'draws' where user_id=$1 and season_id=$2",[A,testSeason]);
  const archive=await scalar("select standing as value from private.ranked_snapshots where user_id=$1 and season_id=$2",[A,testSeason]);
  for(const [index,[month,next]] of [[june,july],[july,august],[august,september]].entries()) {
    if(index<2) await declareOfficial(next!);
    await seedSeason(month!);
    await startMonth(next!);
    assert.equal((await seasonBoard(A,next!)).your_position,null);
    assert.equal((await seasonBoard(A,next!)).your_placement_matches,0);
    await confirm(month!);
    await confirm(month!);
    const data=await progression(A);
    assert.equal(data.progress?.hall_of_fame?.value,index+1);
    assert.equal(data.achievements.some(row=>row.achievement_id==="hall_of_fame"),index===2);
  }
  const current=await progression(A);
  assert.equal(current.total_xp,2700);
  assert.equal(current.equipped_title_id,"rival");
  assert.ok(current.achievements.some(row=>row.achievement_id==="rival"));
  assert.deepEqual(await scalar(`select jsonb_build_array(wins,losses,current_streak,best_streak) as value from profiles where id=$1`,[A]),[17,3,2,4]);
  assert.deepEqual(current.season_history?.map(row=>[row.season_id,row.official]),[[august,true],[july,true],[june,true],[testSeason,false]]);
  assert.deepEqual(current.season_history?.[0],{season_id:august,rank:1,rp:1160,matches:10,wins:8,losses:1,draws:1,official:true});
  assert.equal(current.season_history?.at(-1)?.draws,undefined);
  assert.deepEqual(await scalar("select standing as value from private.ranked_snapshots where user_id=$1 and season_id=$2",[A,testSeason]),archive);
  const peer=await progression(A,B);
  assert.deepEqual(peer.season_history,current.season_history);
  assert.deepEqual(peer.progress,{});
});

test("an official declaration does not override a test cutover marker", async () => {
  await declareOfficial(june);
  await startMonth(june);
  await seedSeason(june);
  await startMonth(july);
  await db.query("update private.ranked_test_resets set season_id=$1",[june]);
  await assert.rejects(confirm(june),/Finalized official non-test/);
  assert.deepEqual(await awards(A),[]);
  assert.equal((await progression(A)).season_history?.[0]?.official,false);
});

test("the frozen minimum opponent count applies to official season awards", async () => {
  await declareOfficial(june);
  await startMonth(june);
  await seedSeason(june);
  await db.query("delete from private.ranked_results where season_id=$1 and player_a=$2",[june,B]);
  await startMonth(july);
  const board=await seasonBoard(B,june);
  assert.equal(board.your_position?.rank,2);
  assert.equal(board.your_position?.distinct_opponents,1);
  await confirm(june);
  assert.deepEqual(await awards(B),[]);
  assert.deepEqual(await awards(A),["season_champion","season_finisher","season_podium"]);
});

test("a normal ranked match crosses level 5 with the existing 100 XP award", async () => {
  await db.query("update profiles set total_xp=1960 where id=$1",[A]);
  const call = (user: string, action: string, body: object = {}) => scalar<TimeSnapshot>(
    "select arena_time_request($1,$2,$3::jsonb) as value",[user,action,JSON.stringify(body)],
  );
  const settings={ mode:"items", duration_seconds:210, unit_scope:"all" };
  const match_id=(await call(A,"matchmake",settings)).match!.id;
  await call(B,"matchmake",settings);
  await call(A,"ready",{match_id});
  const ready=(await call(B,"ready",{match_id})).match!;
  await clock(ready.started_at!);
  let snapshot=await call(A,"restore",{match_id});
  for(let i=0;i<5;i++) {
    const instance_id=snapshot.question!.instance_id;
    const choice_id=await scalar<string>(
      `select i.choice_ids->>q.correct_answer as value from private.arena_time_instances i
       join private.arena_time_questions q on q.id=i.question_id where i.id=$1`,[instance_id],
    );
    await db.exec("select set_config('fixture.season_rewards_now',(private.ranked_clock()+interval '1 second')::text,false)");
    snapshot=await call(A,"answer",{match_id,instance_id,choice_id});
  }
  await clock(ready.ends_at!);
  await db.query("update private.arena_time_state set last_seen=private.ranked_clock() where match_id=$1",[match_id]);
  const settled=(await call(A,"restore",{match_id})).match!.result!.players.find(p=>p.user_id===A)!;
  assert.equal(settled.xp_before,1960);
  assert.equal(settled.xp_earned,100);
  assert.equal(settled.total_xp,2060);
  assert.equal(settled.level_before,5);
  assert.equal(settled.level_after,6);
});
