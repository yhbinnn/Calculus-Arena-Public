import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, after, beforeEach, afterEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { A, B, C, sessionId, setupBattleDb } from "./helpers/battle-db";
import { achievementDefinitions, activeAchievements, legacyAchievements } from "../src/features/progression/catalog";
import { rankTiers } from "../src/features/seasons/tiers";
import type { PlayerProgression } from "../src/features/progression/rules";
import type { TimeSnapshot } from "../src/features/time-attack/types";

const db = new PGlite();
const time = "2096-03-10T03:00:00Z";
const season = "2096-03-01";
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (value: string) => scalar("select set_config('fixture.achievement_now',$1,false) as value", [value]);
const advance = (seconds: number) => scalar(
  "select set_config('fixture.achievement_now',(private.arena_time_now()+$1*interval '1 second')::text,false) as value", [seconds],
);

const migration = (file: string) => readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
const command = (user: string, action: string, payload: object = {}) => scalar<TimeSnapshot>(
  "select public.arena_time_request($1,$2,$3::jsonb) as value", [user, action, JSON.stringify(payload)],
);
const awards = async (user: string) =>
  (await db.query<{ achievement_id: string }>("select achievement_id from user_achievements where user_id=$1 order by achievement_id", [user]))
    .rows.map(row => row.achievement_id);
const progress = (user: string) => scalar<Record<string, { value: number; accuracy: number | null; eligible: boolean }>>(
  "select jsonb_object_agg(id,to_jsonb(p)-'id') as value from private.achievement_progress($1) p", [user],
);

async function beginMatch(a=A,b=B) {
  const settings = { mode: "items", duration_seconds: 210, unit_scope: "all" };
  const match_id = (await command(a,"matchmake",settings)).match!.id;
  assert.equal((await command(b,"matchmake",settings)).match!.id,match_id);
  await command(a,"ready",{match_id});
  const ready = (await command(b,"ready",{match_id})).match!;
  await clock(ready.started_at!);
  await command(a,"restore",{match_id});
  await command(b,"restore",{match_id});
  return ready;
}

async function answer(user: string, match_id: string, correct: boolean) {
  const snapshot = await command(user,"restore",{match_id});
  const instance_id=snapshot.question!.instance_id;
  const choice_id=await scalar<string>(
    `select i.choice_ids->>choice.key as value from private.arena_time_instances i
      join private.arena_time_questions q on q.id=i.question_id
      cross join lateral jsonb_each_text(i.choice_ids) choice
      where i.id=$1 and (choice.key=q.correct_answer)=$2 and not choice.key=any(i.eliminated)
      order by choice.key limit 1`,[instance_id,correct],
  );
  await advance(3);
  await command(user,"answer",{match_id,instance_id,choice_id});
}

async function finish(match: NonNullable<TimeSnapshot["match"]>) {
  await clock(match.ends_at!);
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",[match.id]);
  return (await command(A,"restore",{match_id:match.id})).match!.result!;
}

async function win(attempts=5) {
  const match = await beginMatch();
  for (let i=0;i<attempts;i++) {
    if (i % 5 === 0) await command(B,"restore",{match_id:match.id});
    await answer(A,match.id,true);
  }
  return { match, result: await finish(match) };
}

async function withIdentity<T>(user: string, fn: () => Promise<T>) {
  await db.exec("savepoint progression_identity");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub:user,session_id:sessionId(user),amr:[{method:"oauth"}] }),
    ]);
    await db.exec("set local role authenticated");
    const value=await fn();
    await db.exec("reset role; release progression_identity");
    return value;
  } catch(error) {
    await db.exec("rollback to progression_identity; release progression_identity");
    throw error;
  }
}

let historicMatch: string;
let historicResult: unknown;
before(async () => {
  await setupBattleDb(db,true,true,undefined,true,true,true,true,true,true,true,true,true,true,true,true);
  await db.exec(`
    create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
      as $$select current_setting('fixture.achievement_now')::timestamptz$$;
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
      as $$select private.arena_time_now()$$;
  `);
  await clock(time);
  await db.exec(await migration("20261124142105_ranked_competitive_integrity.sql"));
  await db.exec(await migration("20261124144623_ranked_season_attribution.sql"));
  await db.exec("select private.activate_unified_ranked_test('2096-03-01','RESET CURRENT TEST SEASON TO ZERO')");
  await db.query("insert into user_achievements(user_id,achievement_id,unlocked_at) values($1,'rival','2095-12-01T00:00:00Z'),($1,'speed_demon','2095-12-01T00:00:00Z')", [A]);
  await db.query("update profiles set equipped_title_id='rival' where id=$1",[A]);
  const historic=await win();
  historicMatch=historic.match.id;
  historicResult=historic.result;
  await db.exec(await migration("20261124150111_ranked_achievement_collection.sql"));
  await db.exec(await migration("20261124225514_ranked_tier_achievement_thresholds.sql"));
});
after(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

test("catalog matches the server, tiers match ranked definitions, and backfill preserves earned titles and results", async () => {
  assert.equal(activeAchievements.length,38);
  assert.equal(activeAchievements.filter(a=>a.category==="seasonal" && a.metric===null).length,4);
  assert.deepEqual(legacyAchievements.map(a=>a.id),["rival","speed_demon"]);
  const server = await scalar<Record<string, { title: string | null; target: number; metric: string | null }>>(
    "select jsonb_object_agg(id,to_jsonb(c)-'id') as value from private.achievement_catalog c",
  );
  for (const {id,title,target,metric} of achievementDefinitions) assert.deepEqual(server[id],{title,target,metric});
  assert.deepEqual(activeAchievements.filter(a=>a.metric==="tier_rp").map(a=>a.target),rankTiers.slice(2).map(t=>t.minimumRp));
  assert.equal((await progress(A)).experienced_solver!.value,5);
  assert.equal((await progress(B)).experienced_solver!.value,0);
  assert.deepEqual(await scalar("select result as value from arena_time_matches where id=$1",[historicMatch]),historicResult);
  const profile = await withIdentity(A,()=>scalar<PlayerProgression>("select get_player_progression($1) as value",[A]));
  assert.equal(profile.equipped_title_id,"rival");
  assert.equal(Date.parse(profile.achievements.find(a=>a.achievement_id==="rival")!.unlocked_at),Date.parse("2095-12-01T00:00:00Z"));
  assert.equal(profile.progress?.experienced_solver?.value,5);
  assert.deepEqual((await withIdentity(B,()=>scalar<PlayerProgression>("select get_player_progression($1) as value",[A]))).progress,{});
  assert.equal(await scalar("select has_function_privilege('authenticated','private.capture_achievement_match(uuid,uuid,uuid,text)','EXECUTE') as value"),false);
});

test("counted forfeits reach career and tier milestones, do not advance performance, and an owned title appears on the board", async () => {
  for (let i=0;i<4;i++) {
    const match=await beginMatch();
    await command(B,"leave",{match_id:match.id});
  }
  const owned=await awards(A);
  assert.ok(owned.includes("contender"));
  assert.ok(owned.includes("golden_solver"));
  assert.ok(!owned.includes("hot_streak"));
  assert.equal((await progress(A)).experienced_solver!.value,5);
  assert.equal(await scalar("select total_xp as value from profiles where id=$1",[A]),100);

  await assert.rejects(withIdentity(A,()=>scalar("select equip_profile_title('contender') as value")),/locked or unavailable/);
  await assert.rejects(withIdentity(B,()=>scalar("select equip_profile_title('rival') as value")),/locked or unavailable/);
  await withIdentity(A,()=>scalar("select equip_profile_title('perfect_run') as value"));
  const title=await withIdentity(A,()=>scalar(
    "select ranked_board()->'your_position'->>'equipped_title_id' as value",
  ));
  assert.equal(title,"perfect_run");
});

test("performance evidence, duplicate settlement, excluded games, and achievement streak resets", async () => {
  const second=await win(15);
  const unlocked=second.result.players.find(p=>p.user_id===A)!.new_achievements!;
  for(const id of ["precision_solver","flawless_victory","the_perfectionist","unstoppable","beyond_limits"]) assert.ok((unlocked as string[]).includes(id),id);
  assert.equal((await progress(A)).hot_streak!.value,2);
  const before=await progress(A);
  const totalXp=await scalar("select total_xp as value from profiles where id=$1",[A]);
  await db.query("select private.arena_time_finish($1,'time_limit')",[second.match.id]);
  assert.deepEqual(await progress(A),before);
  assert.equal(await scalar("select total_xp as value from profiles where id=$1",[A]),totalXp);
  assert.deepEqual(await scalar("select private.award_ranked_achievement_collection($1,$2,$2,'time_limit') as value",[second.match.id,A]),[]);

  // A counted forfeit win leaves the achievement streak at two. A counted
  // loss resets even with no answers, so the next timed win starts at one.
  const forfeit=await beginMatch();
  await command(B,"leave",{match_id:forfeit.id});
  const loss=await beginMatch();
  await command(A,"leave",{match_id:loss.id});
  const fifth=await win();
  assert.equal(await scalar("select win_streak as value from private.achievement_matches where match_id=$1 and user_id=$2",[fifth.match.id,A]),1);
  assert.ok(!(await awards(A)).includes("hot_streak"));
  const draw=await beginMatch();
  await answer(A,draw.id,true);
  await answer(B,draw.id,true);
  assert.equal((await finish(draw)).winner,null);
  assert.equal((await progress(A)).hot_streak!.value,0);

  await db.query("insert into private.ranked_integrity(season_id,user_id,confirmed,reason,reviewer) values($1,$2,true,'isolated fixture',$3)",[season,B,C]);
  const beforeHold=await progress(A);
  const held=await win();
  assert.equal(held.result.players[0]!.xp_earned,0);
  assert.deepEqual(held.result.players[0]!.new_achievements,[]);
  assert.deepEqual(await progress(A),beforeHold);
});

test("canonical questions deduplicate repeated answers and preserve first-attempt accuracy in All Units", async () => {
  const questions=(await db.query<{ id: string }>(`select q.id from private.arena_time_questions q
    where q.unit=1 and q.publication_status='published' and q.validation_status='validated' and q.review_hold is null
     and not exists(select 1 from private.achievement_questions a where a.user_id=$1 and a.question_id=q.id)
    order by q.id limit 4`,[A])).rows.map(row=>row.id);
  assert.equal(questions.length,4);
  await db.query("update private.arena_time_questions set publication_status='archived' where not(id=any($1::text[]))",[questions]);
  const initial=(await progress(A)).limit_breaker!.value;
  const match=await beginMatch();
  const first=(await command(A,"restore",{match_id:match.id})).question!.id;
  for(let i=0;i<9;i++) await answer(A,match.id,i!==0);
  await finish(match);
  const row=await scalar<{ first_correct: boolean; ever_correct: boolean }>(
    "select jsonb_build_object('first_correct',first_correct,'ever_correct',ever_correct) as value from private.achievement_questions where user_id=$1 and question_id=$2",[A,first],
  );
  assert.deepEqual(row,{first_correct:false,ever_correct:true});
  assert.equal((await progress(A)).limit_breaker!.value,initial+4);
  const more=await beginMatch();
  for(let i=0;i<5;i++) await answer(A,more.id,true);
  await finish(more);
  assert.equal((await progress(A)).limit_breaker!.value,initial+4);
  assert.deepEqual(await scalar("select first_correct as value from private.achievement_questions where user_id=$1 and question_id=$2",[A,first]),false);
});

test("each unit requires 20 distinct attempts and at least exactly 85 percent, and the capstone requires all five", async () => {
  await db.query(`insert into private.achievement_questions
    select $1,'threshold-'||unit||'-'||n,unit,private.arena_time_now(),gen_random_uuid(),n<=17,n<=17,false
    from generate_series(1,5) unit cross join generate_series(1,20) n where unit<>5 or n<20`,[C]);
  let state=await progress(C);
  assert.deepEqual(state.limit_breaker,{value:20,accuracy:85,eligible:true});
  assert.equal(state.curve_whisperer!.value,19);
  assert.equal(state.curve_whisperer!.eligible,false);
  assert.deepEqual(state.calculus_master,{value:4,accuracy:null,eligible:false});
  await db.query(`insert into private.achievement_questions
    values($1,'threshold-5-20',5,private.arena_time_now(),gen_random_uuid(),false,false,false)`,[C]);
  state=await progress(C);
  assert.deepEqual(state.curve_whisperer,{value:20,accuracy:85,eligible:true});
  assert.deepEqual(state.calculus_master,{value:5,accuracy:null,eligible:true});
  await db.query("update private.achievement_questions set first_correct=false where user_id=$1 and question_id='threshold-5-17'",[C]);
  assert.deepEqual((await progress(C)).curve_whisperer,{value:20,accuracy:80,eligible:false});
});

test("upsets require both placements before the match and use the verified 10x Elo gap", async () => {
  for(let i=0;i<3;i++) {
    const match=await beginMatch();
    await command(B,"leave",{match_id:match.id});
  }
  const setGap=()=>db.query("update private.ranked_players set rp=case when user_id=$2 then 1000 else 1200 end where season_id=$1 and user_id in($2,$3)",[season,A,B]);
  await setGap();
  await win();
  assert.equal((await progress(A)).giant_slayer!.value,0);
  await setGap();
  const upset=await win();
  assert.equal((await progress(A)).against_the_odds!.value,2000);
  assert.ok(upset.result.players[0]!.new_achievements!.includes("giant_slayer"));
  assert.ok(upset.result.players[0]!.new_achievements!.includes("against_the_odds"));
});

test("only verified successful manual uses, shield blocks and doubled correct answers are credited once", async () => {
  const match=await beginMatch();
  const match_id=match.id;
  const use=async (user: string, kind: string) => {
    const item_id=await scalar<string>("insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,$3,private.arena_time_now()) returning id as value",[match_id,user,kind]);
    await command(user,"item",{match_id,item_id});
    return item_id;
  };
  await db.query("update private.arena_time_state set shield=false,shield_until=null where match_id=$1",[match_id]);
  await use(A,"double_points");
  await use(A,"fifty_fifty");
  await answer(A,match_id,true);
  for(let i=0;i<4;i++) await answer(A,match_id,true);
  for(let i=0;i<5;i++) await answer(B,match_id,false);
  // Correct answers can draw automatic shields, so explicitly set state before
  // testing one blocked attack and two landed effects.
  await db.query("update private.arena_time_state set shield=true,shield_until=private.arena_time_now()+interval '20 seconds' where match_id=$1 and user_id=$2",[match_id,B]);
  const block=await use(A,"blackout");
  await db.query("update private.arena_time_state set shield=false,shield_until=null where match_id=$1 and user_id=$2",[match_id,B]);
  const blackout=await use(A,"blackout");
  await use(A,"shuffle");
  await db.query(`insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id)
   select match_id,actor,target,kind,at,item_kind,item_id from private.arena_time_events where item_id in($1,$2) and kind in('item_used','shield_blocked')`,[block,blackout]);
  await finish(match);
  const player=await progress(A);
  assert.equal(player.lights_out!.value,1);
  assert.equal(player.chaos_theory!.value,1);
  assert.equal(player.double_trouble!.value,1);
  assert.equal(player.tactician!.value,4);
  assert.ok((await awards(A)).includes("tactician"));
  assert.equal((await progress(B)).guardian!.value,1);
});

test("Hot Streak and Dominant unlock on the third and fifth eligible consecutive wins", async () => {
  for(let expected=2;expected<=5;expected++) {
    const {result}=await win();
    const newly=result.players[0]!.new_achievements!;
    assert.equal(newly.includes("hot_streak"),expected===3);
    assert.equal(newly.includes("dominant"),expected===5);
    assert.equal((await progress(A)).dominant!.value,expected);
  }
});

test("hard-question progress uses frozen difficulty and counts each canonical ID once", async () => {
  const pool=(await db.query<{ id: string }>(`select q.id from private.arena_time_questions q
   where q.unit=1 and q.publication_status='published' and q.validation_status='validated' and q.review_hold is null
   and not exists(select 1 from private.achievement_questions a where a.user_id=$1 and a.question_id=q.id)
   order by q.id limit 4`,[A])).rows.map(row=>row.id);
  await db.query("update private.arena_time_questions set publication_status='archived' where not(id=any($1::text[]))",[pool]);
  await db.query("update private.arena_time_questions set difficulty=4 where id=any($1::text[])",[pool]);
  const match=await beginMatch();
  await db.query("update private.arena_time_questions set difficulty=1 where id=any($1::text[])",[pool]);
  const before=(await progress(A)).sharp_mind!.value;
  for(let i=0;i<9;i++) await answer(A,match.id,true);
  await finish(match);
  assert.equal((await progress(A)).sharp_mind!.value,before+4);
});
