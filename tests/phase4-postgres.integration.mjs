// Requires a fresh local native PostgreSQL database named calculus_phase4_test.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { after, before, test } from "node:test";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://127.0.0.1:1/calculus_phase4_test");
assert.ok(process.env.TEST_DATABASE_URL, "Set TEST_DATABASE_URL to a fresh local database");
assert.ok(
  ["postgres:", "postgresql:"].includes(url.protocol) &&
  ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
  url.pathname === "/calculus_phase4_test" && !url.search && !url.hash,
  "Use a fresh local calculus_phase4_test database",
);
const pool = new pg.Pool({ connectionString: url.toString(), max: 9, statement_timeout: 20000 });
const [A, B, C, D] = Array.from({length:4}, (_, i) => `00000000-0000-4000-8000-00000000000${i+1}`);
const migrations = new URL("../supabase/migrations/", import.meta.url);
const upgrades = [
  "20261124142105_ranked_competitive_integrity.sql",
  "20261124144623_ranked_season_attribution.sql",
  "20261124150111_ranked_achievement_collection.sql",
  "20261124160719_lifetime_levels_season_rewards.sql",
];
const value = async (db, sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
const clock = (db, stamp) => db.query("select set_config('fixture.qa_now',$1,false)", [new Date(stamp).toISOString()]);
const advance = (db, seconds) => db.query(
  "select set_config('fixture.qa_now',(private.ranked_clock()+$1*interval '1 second')::text,false)", [seconds],
);

async function role(db, name, fn, user) {
  await db.query("begin");
  try {
    if (user) await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({sub:user,session_id:user,amr:[{method:"oauth"}]}),
    ]);
    await db.query(name === "service_role" ? "set local role service_role" : "set local role authenticated");
    const result = await fn();
    await db.query("commit");
    return result;
  } catch(error) {
    await db.query("rollback");
    throw error;
  }
}
const call = (db, user, command, body = {}) => role(db,"service_role",()=>value(db,
  "select public.arena_time_request($1,$2,$3::jsonb) as value",[user,command,JSON.stringify(body)]));
const userRpc = (db,user,sql,args=[]) => role(db,"authenticated",()=>value(db,sql,args),user);
const board = (db,user,season=null) => userRpc(db,user,"select ranked_board($1) as value",[season]);
async function room(db,a=A,b=B,unit=1) {
  const settings={mode:"items",duration_seconds:210,unit_scope:unit};
  const match_id=(await call(db,a,"matchmake",settings)).match.id;
  assert.equal((await call(db,b,"matchmake",settings)).match.id,match_id);
  await call(db,a,"ready",{match_id});
  const match=(await call(db,b,"ready",{match_id})).match;
  assert.equal(match.unit_scope,unit);
  assert.equal(new Date(match.ends_at)-new Date(match.started_at),210000);
  await clock(db,match.started_at);
  await call(db,a,"restore",{match_id});
  await call(db,b,"restore",{match_id});
  return match;
}
async function answers(db,match,user,count,lastWrong=false) {
  const submitted=[];
  for(let n=0;n<count;n++) {
    const q=(await call(db,user,"restore",{match_id:match.id})).question;
    const right=!lastWrong || n<count-1;
    const {rows:[choice]}=await db.query(`select token.key as label,token.value as id from private.arena_time_instances i
      join private.arena_time_questions q on q.id=i.question_id cross join lateral jsonb_each_text(i.choice_ids) token
      where i.id=$1 and (token.key=q.correct_answer)=$2 and not token.key=any(i.eliminated)
      order by token.key limit 1`,[q.instance_id,right]);
    await advance(db,3);
    const reply=await call(db,user,"answer",{match_id:match.id,instance_id:q.instance_id,choice_id:choice.id});
    assert.equal(reply.feedback.correct,right);
    submitted.push(choice.label);
  }
  return submitted;
}
async function finish(db,match,user=A) {
  await clock(db,match.ends_at);
  await db.query("update private.arena_time_state set last_seen=private.ranked_clock() where match_id=$1",[match.id]);
  return (await call(db,user,"restore",{match_id:match.id})).match.result;
}
async function timed(db,a=A,b=B,unit=1,win=a) {
  const match=await room(db,a,b,unit);
  await answers(db,match,a,5,a!==win);
  await answers(db,match,b,5,b!==win);
  const result=await finish(db,match,a);
  assert.equal(result.winner,win);
  return {match,result};
}
const dbStats = (db, user) => value(db,`select jsonb_build_object(
  'xp',total_xp,'wins',wins,'losses',losses,'streak',current_streak) as value
  from profiles where id=$1`,[user]);
const now = "2098-02-10T00:00:00Z";
const march = "2098-03-01";
const april = "2098-04-01";

let owner;
before(async () => {
  owner = await pool.connect();
  assert.equal(await value(owner,"select count(*)::int as value from pg_tables where schemaname='public'"),0);
  await owner.query(`
    do $$begin
     if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;
     if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
     if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls;end if;
    end $$;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
    create table auth.identities(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users,provider text,identity_data jsonb);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth,public,storage to anon,authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    create publication supabase_realtime;
  `);
  for(const file of (await readdir(migrations)).sort().filter(f=>f.endsWith(".sql") && f<upgrades[0])) {
    await owner.query(await readFile(new URL(file,migrations),"utf8"));
    if (file.endsWith("_time_attack_items.sql")) {
      await owner.query(await readFile(new URL("../supabase/seed.sql", import.meta.url), "utf8"));
    }
  }
  await owner.query(`
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
     as $$select current_setting('fixture.qa_now')::timestamptz$$;
    create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
     as $$select private.ranked_clock()$$;
  `);
  for(const [n,id] of [A,B,C,D].entries()) {
    const email=`fixture${n}@school.example`;
    await owner.query("insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",[id,email]);
    await owner.query("insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",[id,JSON.stringify({email,email_verified:true})]);
    await owner.query("insert into auth.sessions values($1,$1)",[id]);
    await owner.query("insert into profiles(id,email,real_name,nickname,onboarding_completed,role) values($1,$2,'Fixture Student',$3,true,$4)",[id,email,`Player_${n}`,id===C?"admin":"student"]);
  }
  await clock(owner,"2098-01-02T00:00:00Z");
  await owner.query("select private.activate_unified_ranked_test('2098-01-01','RESET CURRENT TEST SEASON TO ZERO')");
});
after(async()=>{owner?.release(); await pool.end();});

test("sequential Phase 3 upgrade on native PostgreSQL preserves a populated pre-update history", async t=>{
  for(const month of ["01","02"]) {
    for(let n=0;n<20;n++) {
      await clock(owner,`2098-${month}-${String(2+Math.floor(n/5)).padStart(2,"0")}T${String(n%5).padStart(2,"0")}:00:00Z`);
      await timed(owner,A,B,1,n%2===0?A:B);
    }
  }
  await clock(owner,now);
  await userRpc(owner,A,"select equip_profile_title('perfect_run') as value");
  const protectedQueries=[
    "select jsonb_agg(to_jsonb(u) order by id) as value from auth.users u",
    "select jsonb_agg(to_jsonb(p) order by id) as value from profiles p",
    "select jsonb_agg(to_jsonb(q) order by id) as value from private.arena_time_questions q",
    "select jsonb_agg(to_jsonb(m) order by id) as value from arena_time_matches m",
    "select jsonb_agg(to_jsonb(r) order by match_id) as value from private.ranked_results r",
    "select jsonb_agg(to_jsonb(p) order by season_id,user_id) as value from private.ranked_players p",
    "select jsonb_agg(to_jsonb(s) order by id) as value from ranked_seasons s where finalized_at is not null",
    "select jsonb_agg(to_jsonb(s) order by season_id,user_id) as value from private.ranked_snapshots s",
  ];
  const readProtected=async()=>{
    const rows=[];
    for(const sql of protectedQueries) rows.push(await value(owner,sql));
    return rows;
  };
  const baseline=await readProtected();
  const oldAwards=await value(owner,"select jsonb_agg(to_jsonb(a) order by user_id,achievement_id) as value from user_achievements a");
  for(const filename of upgrades) {
    const stamp=performance.now();
    await owner.query(await readFile(new URL(filename,migrations),"utf8"));
    t.diagnostic(`${filename}: ${Math.round(performance.now()-stamp)} ms`);
    assert.deepEqual(await readProtected(),baseline);
    const missing=await value(owner,`select count(*)::int as value from jsonb_array_elements($1::jsonb) old
      where not exists(select 1 from user_achievements a where to_jsonb(a)=old)`,[JSON.stringify(oldAwards)]);
    assert.equal(missing,0);
  }
  assert.equal(await value(owner,"select count(*)::int as value from private.achievement_matches"),80);
  t.diagnostic("40 completed matches, 400 graded answers, 80 backfilled participant records");
});

test("two verified fixture identities exercise image answers, items, placement and rank changes", async ()=>{
  await clock(owner,now);
  assert.equal(await userRpc(owner,A,"select public.is_approved_student() as value"),true);
  await assert.rejects(role(owner,"authenticated",()=>value(owner,
    "select public.arena_time_request($1,'restore') as value",[A]),A),/permission denied/);
  const labels=["A","B","C","D","E"];
  const images=labels.map((correct_answer,i)=>({
    schema_version:"2.0",question_id:`CA-0123456789abcdef-Q000${i+1}`,unit:10,topic:"QA fixture",
    difficulty:3,image_path:`images/CA-0123456789abcdef-Q000${i+1}.png`,
    image_sha256:String(i+1).padStart(64,"0"),image_width:800,image_height:500,
    option_count:5,choice_labels:labels,correct_answer,
    validation_status:"unvalidated",publication_status:"draft",
  }));
  await userRpc(owner,C,"select question_bank_import($1::jsonb) as value",[JSON.stringify(images)]);
  for(const {question_id} of images) {
    await userRpc(owner,C,"select question_bank_transition($1,'validate',1) as value",[question_id]);
    await userRpc(owner,C,"select question_bank_transition($1,'publish',2) as value",[question_id]);
  }
  await userRpc(owner,C,"select ranked_declare_official($1,'QA declaration') as value",[march]);
  await clock(owner,"2098-03-01T00:00:00+09:00");
  assert.equal((await board(owner,A)).your_placement_matches,0);
  await userRpc(owner,C,"select ranked_configure(3,5,1,false,'QA participation') as value");
  await owner.query("update profiles set total_xp=1960 where id=$1",[A]);
  let match=await room(owner,A,B,10);
  const publication=await value(owner,`select array_agg(tablename::text order by tablename) as value
    from pg_publication_tables where pubname='supabase_realtime' and tablename like 'arena_time_%'`);
  assert.deepEqual(publication,["arena_time_matches","arena_time_players"]);
  const visiblePlayers=user=>userRpc(owner,user,`select count(*)::int as value
    from public.arena_time_players where match_id=$1`,[match.id]);
  assert.equal(await visiblePlayers(A),2);
  assert.equal(await visiblePlayers(B),2);
  assert.equal(await visiblePlayers(D),0);
  const posed=(await call(owner,A,"restore",{match_id:match.id})).question;
  assert.deepEqual(posed.choices.map(c=>c.label),labels);
  const firstAnswer=await value(owner,`select q.correct_answer as value from private.arena_time_instances i
    join private.arena_time_questions q on q.id=i.question_id where i.id=$1`,[posed.instance_id]);
  const use=async kind=>{
    const item_id=await value(owner,`insert into private.arena_time_items(match_id,user_id,kind,awarded_at)
     values($1,$2,$3,private.ranked_clock()) returning id as value`,[match.id,A,kind]);
    return call(owner,A,"item",{match_id:match.id,item_id});
  };
  const reduced=(await use("fifty_fifty")).question;
  assert.equal(reduced.choices.filter(c=>c.disabled).length,3);
  assert.equal(reduced.choices.find(c=>c.label===firstAnswer).disabled,false);
  await use("double_points");
  assert.deepEqual((await answers(owner,match,A,5)).sort(),labels);
  const scores=(await call(owner,B,"restore",{match_id:match.id})).players;
  assert.equal(scores.find(p=>p.user_id===A).streak,5);
  assert.ok(scores.find(p=>p.user_id===A).score>posed.base_points*5);
  await answers(owner,match,B,5,true);
  let result=await finish(owner,match);
  assert.equal(result.players[0].xp_earned,100);
  assert.equal(result.players[0].level_after,6);
  assert.deepEqual(result.ranked.players,{});
  assert.equal((await board(owner,A)).your_position,null);
  match=await room(owner,A,B,10);
  assert.equal((await call(owner,B,"leave",{match_id:match.id})).match.result.winner,A);
  match=await room(owner,A,B,10);
  await advance(owner,44);
  await call(owner,A,"restore",{match_id:match.id});
  await advance(owner,1);
  result=(await call(owner,A,"restore",{match_id:match.id})).match.result;
  assert.equal(result.reason,"disconnect");
  assert.equal(result.winner,A);
  await timed(owner,A,B,10);
  result=(await timed(owner,A,B,10)).result;
  assert.deepEqual(new Set(result.ranked.placement_completed),new Set([A,B]));
  assert.equal((await board(owner,A)).your_position.matches,5);
  await owner.query("update private.ranked_players set rp=1049 where season_id=$1 and user_id in($2,$3)",[march,A,B]);
  result=(await timed(owner,A,B,10)).result;
  assert.deepEqual(result.ranked.players[A],{before:1049,after:1061});
  await owner.query("update private.ranked_players set rp=1061 where season_id=$1 and user_id=$2",[march,B]);
  result=(await timed(owner,A,B,10,B)).result;
  assert.deepEqual(result.ranked.players[A],{before:1061,after:1049});
  await userRpc(owner,A,"select equip_profile_title('perfect_run') as value");
  assert.equal((await board(owner,B)).entries.find(p=>p.user_id===A).equipped_title_id,"perfect_run");
  assert.ok((await userRpc(owner,A,"select get_player_progression($1) as value",[A])).achievements.some(p=>p.achievement_id==="perfect_run"));
});

test("native concurrent settlement, duplicate restores, and rollover preserve both ledgers exactly once", async t=>{
  const clients=await Promise.all(Array.from({length:5},()=>pool.connect()));
  try {
    const [first,second,retryFirst,retrySecond,rollover]=clients;
    const beforeEnd="2098-03-31T23:59:10+09:00";
    await Promise.all([clock(first,beforeEnd),clock(second,beforeEnd)]);
    const m1=await room(first,A,B,10);
    const m2=await room(second,C,D,10);
    await Promise.all([
      (async()=>{await answers(first,m1,A,5);await answers(first,m1,B,5,true);})(),
      (async()=>{await answers(second,m2,C,5);await answers(second,m2,D,5,true);})(),
    ]);
    await clock(owner,"2098-04-01T00:00:00+09:00");
    assert.equal((await board(owner,A,march)).season.finalized_at,null);
    const balances=[await dbStats(owner,A),await dbStats(owner,C)];
    const end=m1.ends_at;
    assert.equal(m2.ends_at,end);
    await owner.query("update private.arena_time_state set last_seen=$1 where match_id in($2,$3)",[end,m1.id,m2.id]);
    await Promise.all(clients.map(db=>clock(db,end)));
    const backendIds=await Promise.all(clients.map(db=>value(db,"select pg_backend_pid() as value")));
    assert.equal(new Set(backendIds).size,5);
    t.diagnostic(`five distinct PostgreSQL backends: ${backendIds.join(", ")}`);
    await owner.query("begin");
    let concurrent;
    try {
      await owner.query("select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0))");
      concurrent=Promise.all([
        call(first,A,"restore",{match_id:m1.id}),call(second,C,"restore",{match_id:m2.id}),
        call(retryFirst,B,"restore",{match_id:m1.id}),call(retrySecond,D,"restore",{match_id:m2.id}),
        role(rollover,"service_role",()=>value(rollover,"select ranked_rollover() as value")),
      ]);
      // Keep errors handled until the test releases the deliberate PG lock barrier.
      void concurrent.catch(()=>{});
      let waiting=0;
      for(let attempt=0;attempt<60 && waiting<3;attempt++) {
        waiting=await value(owner,`select count(*)::int as value from pg_locks
          where pid=any($1::int[]) and locktype='advisory' and not granted`,[backendIds]);
        if(waiting<3) await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert.equal(waiting,3,"both matches and rollover must overlap at the season lock");
    } finally {
      await owner.query("commit");
    }
    const [a,b,aRetry,bRetry]=await concurrent;
    assert.deepEqual(a.match.result,aRetry.match.result);
    assert.deepEqual(b.match.result,bRetry.match.result);
    assert.equal(a.match.result.ranked.season_id,march);
    assert.equal(b.match.result.ranked.season_id,march);
    assert.equal(await value(owner,"select count(*)::int as value from private.ranked_results where match_id in($1,$2)",[m1.id,m2.id]),2);
    assert.equal(await value(owner,"select count(*)::int as value from private.achievement_matches where match_id in($1,$2)",[m1.id,m2.id]),4);
    assert.equal((await dbStats(owner,A)).xp,balances[0].xp+100);
    assert.equal((await dbStats(owner,C)).xp,balances[1].xp+100);
    assert.equal(await value(owner,`select count(*)::int as value from user_achievements
      where user_id=$1 and achievement_id='first_blood'`,[C]),1);
    const old=await board(owner,A,march);
    assert.ok(old.season.finalized_at);
    assert.equal(old.your_position.matches,8);
    assert.equal((await board(owner,A,april)).your_position,null);
    assert.equal(await value(owner,`select count(*)::int as value from private.ranked_audit
      where season_id=$1 and action='finalized'`,[march]),1);

    await Promise.all([clock(first,end),clock(second,end)]);
    await Promise.all([first,second].map(db=>userRpc(db,C,
      "select ranked_confirm_season_awards($1,'QA verified season') as value",[march])));
    assert.equal(await value(owner,`select count(*)::int as value from private.ranked_audit
      where season_id=$1 and action='official_season_rewards_confirmed'`,[march]),1);
    assert.equal(await value(owner,"select count(*)::int as value from private.ranked_reviews where season_id=$1",[march]),0);
    const profile=await userRpc(owner,A,"select get_player_progression($1) as value",[A]);
    assert.ok(profile.achievements.some(a=>a.achievement_id==="season_finisher"));
    assert.equal(profile.season_history.find(s=>s.season_id===march).rp,old.your_position.rp);
  } finally {
    clients.forEach(db=>db.release());
  }
});
