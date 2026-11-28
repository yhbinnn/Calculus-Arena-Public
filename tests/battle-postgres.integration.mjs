// Real multi-connection test. Deliberately refuses hosted/production database URLs.
// Run with a fresh LOCAL test database: TEST_DATABASE_URL=... npm run test:battle:postgres
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
const target = process.env.TEST_DATABASE_URL;
if (!target)
  throw new Error(
    "Set TEST_DATABASE_URL to a fresh local calculus_battle_test database.",
  );
const url = new URL(target);
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  url.pathname !== "/calculus_battle_test" ||
  !!url.search ||
  !!url.hash
)
  throw new Error(
    "Integration tests require a dedicated local calculus_battle_test database. Hosted targets are forbidden.",
  );
const pool = new pg.Pool({ connectionString: target, max: 8 });
const ids = [1, 2, 3, 4].map(
  (n) =>
    `${n}`.repeat(8) +
    "-" +
    `${n}`.repeat(4) +
    "-4" +
    `${n}`.repeat(3) +
    "-8" +
    `${n}`.repeat(3) +
    "-" +
    `${n}`.repeat(12),
);
const [A, B, C] = ids;
const unifiedCutover = "20261030130740_unified_ranked_battles.sql";
before(async () => {
  const owner = await pool.connect();
  try {
    assert.equal(
      (
        await owner.query(
          "select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'",
        )
      ).rows[0].count,
      0,
      "Use a fresh empty test database",
    );
    await owner.query(`create role anon;create role authenticated;create role service_role bypassrls;
   -- Match the broad public-schema defaults observed read-only on hosted Supabase.
   alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
   alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
   create schema auth;create schema storage;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
   create table auth.identities(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users,provider text,identity_data jsonb);
   create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
   create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
   grant usage on schema auth,public,storage to anon,authenticated,service_role;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,unique(bucket_id,name));alter table storage.objects enable row level security;
   create publication supabase_realtime;
  `);
    // Start with the historical schema. The cutover test applies the two
    // unified migrations after exercising the legacy Classic and Item flows.
    for (const file of (
      await readdir(new URL("../supabase/migrations/", import.meta.url))
    ).sort().filter((file) => file.endsWith(".sql") && file < unifiedCutover)) {
      await owner.query(
        await readFile(
          new URL(`../supabase/migrations/${file}`, import.meta.url),
          "utf8",
        ),
      );
      if (file.endsWith("_time_attack_items.sql")) {
        await owner.query(await readFile(new URL("../supabase/seed.sql", import.meta.url), "utf8"));
      }
    }
    for (const [n, id] of ids.entries()) {
      const email = `test${n}@school.example`;
      await owner.query(
        "insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",
        [id, email],
      );
      await owner.query(
        "insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",
        [id, JSON.stringify({ email, email_verified: true })],
      );
      await owner.query("insert into auth.sessions values($1,$2)", [
        `aaaaaaaa${id.slice(8)}`,
        id,
      ]);
      await owner.query(
        "insert into profiles(id,email,real_name,nickname,onboarding_completed) values($1,$2,'Test Student',$3,true)",
        [id, email, `Student_${n}`],
      );
    }
  } finally {
    owner.release();
  }
});
after(() => pool.end());
const scalar = async (sql, args = []) =>
  (await pool.query(sql, args)).rows[0].value;
async function serverCall(sql, args, waitForPenalty = true) {
  const client = await pool.connect();
  try {
    // Existing outcome fixtures represent normal human play. Respect the real
    // server gate rather than rewriting answers or disabling the new rule.
    if (waitForPenalty && sql.startsWith("select battle_submit_answer")) {
      const gate = (await client.query("select private.battle_answer_available_at($1,$2) as gate", [args[1],args[0]])).rows[0].gate;
      const remaining = gate ? new Date(gate).getTime()-Date.now() : 0;
      if (remaining > 0) await new Promise(r=>setTimeout(r,remaining+5));
    }
    await client.query("begin;set local role service_role");
    const result = await client.query(sql, args);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
let matchId;
test("multiple live PostgreSQL connections cannot pair waiting A twice, even under a held queue lock", async () => {
  matchId = await scalar("select battle_matchmake($1) as value", [A]);
  const blocker = await pool.connect();
  await blocker.query(
    "begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))",
  );
  const competing = [B, C].map((id) =>
    serverCall("select battle_matchmake($1) as value", [id]),
  );
  // Observe both independent backends actually waiting on the advisory lock.
  // This is a lock-contention test, not just Promise.all on a serial connection.
  try {
    const deadline = Date.now() + 3000;
    let waiting = 0;
    while (Date.now() < deadline && waiting < 2) {
      waiting = Number(
        (
          await pool.query(
            "select count(*) from pg_stat_activity where wait_event_type='Lock' and wait_event='advisory' and query like 'select battle_matchmake%'",
          )
        ).rows[0].count,
      );
      if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(
      waiting,
      2,
      "Both matchmaking transactions must contend on the queue lock",
    );
  } finally {
    await blocker.query("commit");
    blocker.release();
  }
  const paired = (await Promise.all(competing)).map(
    (result) => result.rows[0].value,
  );
  assert.equal(paired.filter((id) => id === matchId).length, 1);
  assert.equal(new Set(paired).size, 2);
  assert.equal(
    (
      await pool.query("select * from battle_match_players where match_id=$1", [
        matchId,
      ])
    ).rows.length,
    2,
  );
  const violations = await pool.query(
    "select user_id from battle_match_players where is_current group by user_id having count(*)>1",
  );
  assert.equal(violations.rows.length, 0);
  const peer = (
    await pool.query(
      "select user_id from battle_match_players where match_id=$1 and user_id<>$2",
      [matchId, A],
    )
  ).rows[0].user_id;
  const duplicate = await Promise.all(
    Array.from({ length: 6 }, () =>
      serverCall("select battle_matchmake($1) as value", [peer]),
    ),
  );
  assert.ok(duplicate.every((r) => r.rows[0].value === matchId));
});
test("concurrent duplicate submissions store one answer, and simultaneous last answers finalize exactly once", async () => {
  const peer = (
    await pool.query(
      "select user_id from battle_match_players where match_id=$1 and user_id<>$2",
      [matchId, A],
    )
  ).rows[0].user_id;
  await pool.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [matchId],
  );
  const sql = "select battle_submit_answer($1,$2,$3,'B',$4)";
  const retry = await Promise.allSettled([
    serverCall(sql, [A, matchId, "battle-q1", true]),
    serverCall(sql, [A, matchId, "battle-q1", false]),
  ]);
  assert.equal(retry.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(retry.filter((r) => r.status === "rejected").length, 1);
  await serverCall(sql, [peer, matchId, "battle-q1", false]);
  for (let q = 2; q <= 4; q++)
    await Promise.all([
      serverCall(sql, [A, matchId, `battle-q${q}`, true]),
      serverCall(sql, [peer, matchId, `battle-q${q}`, false]),
    ]);
  await Promise.all([
    serverCall(sql, [A, matchId, "battle-q5", true]),
    serverCall(sql, [peer, matchId, "battle-q5", false]),
  ]);
  const result = await scalar("select battle_snapshot($1,$2) as value", [
    A,
    matchId,
  ]);
  assert.equal(result.match.status, "completed");
  assert.equal(result.match.winner_user_id, A);
  assert.equal(result.match.result_finalized, true);
  const progressionBefore = (
    await pool.query(
      "select id,total_xp from profiles where id in ($1,$2) order by id",
      [A, peer],
    )
  ).rows;
  const achievementsBefore = (
    await pool.query(
      "select * from user_achievements order by user_id,achievement_id",
    )
  ).rows;
  const scoreA = result.match.result.players.find(
    (p) => p.user_id === A,
  ).correct;
  assert.equal(
    progressionBefore.find((p) => p.id === A).total_xp,
    scoreA === 5 ? 100 : 75,
  );
  assert.equal(progressionBefore.find((p) => p.id === peer).total_xp, 50);
  assert.equal(
    Number(
      (
        await pool.query(
          "select count(*) from private.battle_answers where match_id=$1",
          [matchId],
        )
      ).rows[0].count,
    ),
    10,
  );
  await Promise.all(
    Array.from({ length: 8 }, () =>
      pool.query("select private.finalize_battle($1)", [matchId]),
    ),
  );
  const ratings = (
    await pool.query(
      "select id,rating,wins,losses from profiles where id in ($1,$2)",
      [A, peer],
    )
  ).rows;
  assert.deepEqual(
    ratings.find((p) => p.id === A),
    { id: A, rating: 1015, wins: 1, losses: 0 },
  );
  assert.deepEqual(
    ratings.find((p) => p.id === peer),
    { id: peer, rating: 985, wins: 0, losses: 1 },
  );
  assert.deepEqual(
    (
      await pool.query(
        "select id,total_xp from profiles where id in ($1,$2) order by id",
        [A, peer],
      )
    ).rows,
    progressionBefore,
  );
  assert.deepEqual(
    (
      await pool.query(
        "select * from user_achievements order by user_id,achievement_id",
      )
    ).rows,
    achievementsBefore,
  );
});

async function clearLocalCurrentMatches() {
  const matches = (
    await pool.query(
      "select distinct m.id,m.status from battle_matches m join battle_match_players p on p.match_id=m.id where p.is_current",
    )
  ).rows;
  for (const m of matches) {
    const players = (
      await pool.query(
        "select * from battle_match_players where match_id=$1 order by player_slot",
        [m.id],
      )
    ).rows;
    if (m.status === "waiting") {
      await serverCall("select battle_cancel_queue($1,$2)", [
        players[0].user_id,
        m.id,
      ]);
      continue;
    }
    await pool.query(
      "update battle_matches set started_at=clock_timestamp()-interval '5 minutes' where id=$1",
      [m.id],
    );
    for (const p of players)
      for (let q = p.submitted_count + 1; q <= 5; q++)
        await serverCall("select battle_submit_answer($1,$2,$3,'B',false)", [
          p.user_id,
          m.id,
          `battle-q${q}`,
        ]);
  }
}
async function completeNativePair() {
  await clearLocalCurrentMatches();
  const id = (await serverCall("select battle_matchmake($1) as value", [A]))
    .rows[0].value;
  assert.equal(
    (await serverCall("select battle_matchmake($1) as value", [B])).rows[0]
      .value,
    id,
  );
  await pool.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [id],
  );
  for (let q = 1; q <= 5; q++)
    for (const actor of [A, B])
      await serverCall("select battle_submit_answer($1,$2,$3,'B',$4)", [
        actor,
        id,
        `battle-q${q}`,
        actor === A,
      ]);
  return id;
}
async function withQueueContention(calls, queryPattern) {
  const blocker = await pool.connect();
  await blocker.query(
    "begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))",
  );
  const results = calls.map((fn) => fn());
  try {
    const deadline = Date.now() + 3000;
    let waiting = 0;
    while (Date.now() < deadline && waiting < 2) {
      waiting = Number(
        (
          await pool.query(
            "select count(*) from pg_stat_activity where wait_event_type='Lock' and wait_event='advisory' and query like $1",
            [queryPattern],
          )
        ).rows[0].count,
      );
      if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(
      waiting,
      2,
      "Two independent database backends must wait on the shared queue lock",
    );
  } finally {
    await blocker.query("commit");
    blocker.release();
  }
  return Promise.allSettled(results);
}
test("simultaneous two-player rematch requests under actual lock contention create one new match", async () => {
  const source = await completeNativePair();
  const original = await scalar("select battle_snapshot($1,$2) as value", [
    A,
    source,
  ]);
  const before = (
    await pool.query(
      "select id,rating,total_xp,wins,losses from profiles order by id",
    )
  ).rows;
  const count = Number(
    await scalar("select count(*) as value from battle_matches"),
  );
  const calls = await withQueueContention(
    [A, B].map(
      (actor) => () =>
        serverCall("select battle_rematch($1,$2,'request') as value", [
          actor,
          source,
        ]),
    ),
    "select battle_rematch%",
  );
  assert.ok(calls.every((r) => r.status === "fulfilled"));
  const values = calls.map((r) => r.value.rows[0].value);
  const next = values.find((id) => id !== source);
  assert.ok(next);
  assert.equal(
    Number(await scalar("select count(*) as value from battle_matches")),
    count + 1,
  );
  assert.equal(
    (await scalar("select battle_snapshot($1,null) as value", [A])).match.id,
    next,
  );
  assert.equal(
    (await scalar("select battle_snapshot($1,null) as value", [B])).match.id,
    next,
  );
  const retries = await Promise.all(
    Array.from({ length: 6 }, () =>
      serverCall("select battle_rematch($1,$2,'accept') as value", [B, source]),
    ),
  );
  assert.ok(retries.every((r) => r.rows[0].value === next));
  assert.deepEqual(
    (await scalar("select battle_snapshot($1,$2) as value", [A, source])).match
      .result,
    original.match.result,
  );
  assert.deepEqual(
    (
      await pool.query(
        "select id,rating,total_xp,wins,losses from profiles order by id",
      )
    ).rows,
    before,
  );
  assert.equal(
    Number(
      await scalar(
        "select count(*) as value from private.battle_answers where match_id=$1",
        [source],
      ),
    ),
    10,
  );
});
test("normal matchmaking racing rematch acceptance preserves the one-current-match invariant", async () => {
  const source = await completeNativePair();
  await serverCall("select battle_rematch($1,$2,'request')", [A, source]);
  const calls = await withQueueContention(
    [
      () =>
        serverCall("select battle_rematch($1,$2,'accept') as value", [
          B,
          source,
        ]),
      () => serverCall("select battle_matchmake($1) as value", [A]),
    ],
    "select battle_%",
  );
  assert.equal(
    (
      await pool.query(
        "select user_id from battle_match_players where is_current group by user_id having count(*)>1",
      )
    ).rows.length,
    0,
  );
  const rematchResult = calls[0];
  const queueResult = calls[1];
  assert.equal(queueResult.status, "fulfilled");
  if (rematchResult.status === "fulfilled")
    assert.equal(
      rematchResult.value.rows[0].value,
      queueResult.value.rows[0].value,
    );
  else assert.equal(rematchResult.reason.code, "P0001");
  const result = await scalar("select battle_snapshot($1,$2) as value", [
    A,
    source,
  ]);
  assert.equal(result.match.status, "completed");
});
test("Realtime publication contains safe progress tables and never private submissions", async () => {
  const tables = (
    await pool.query(
      "select schemaname,tablename from pg_publication_tables where pubname='supabase_realtime' order by tablename",
    )
  ).rows;
  assert.deepEqual(tables, [
    { schemaname: "public", tablename: "arena_time_matches" },
    { schemaname: "public", tablename: "arena_time_players" },
    { schemaname: "public", tablename: "battle_match_players" },
    { schemaname: "public", tablename: "battle_matches" },
    { schemaname: "public", tablename: "battle_rematch_requests" },
  ]);
});

test("actual function ACLs stay closed under hosted Supabase default grants", async () => {
  const functions = (
    await pool.query(`select n.nspname as schema,p.proname as name,
    pg_get_userbyid(p.proowner) as owner,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'EXECUTE') as anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='public' and p.proname like 'battle_%')
      or (n.nspname='private' and p.proname in ('assert_battle_student','finalize_battle'))`)
  ).rows;
  assert.equal(functions.length, 8);
  const migrationOwner = await scalar("select current_user as value");
  for (const fn of functions) {
    assert.equal(fn.owner, migrationOwner);
    assert.equal(fn.prosecdef, true);
    assert.deepEqual(fn.proconfig, ['search_path=""']);
    assert.equal(fn.public_execute, false, fn.name);
    assert.equal(fn.anon, false, fn.name);
    assert.equal(fn.authenticated, fn.name === "battle_is_member", fn.name);
    // Hosted defaults retain service access to the read-only membership helper.
    assert.equal(fn.service, fn.schema === "public", fn.name);
  }
  const grants = (
    await pool.query(`select c.relname,c.relrowsecurity,
    has_table_privilege('authenticated',c.oid,'SELECT') as can_select,
    has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE') as can_write,
    has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') as anon,
    has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') as service
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','private') and c.relname in ('battle_matches','battle_match_players','battle_answers')`)
  ).rows;
  assert.equal(grants.length, 3);
  for (const row of grants) {
    assert.equal(row.relrowsecurity, true);
    assert.equal(row.can_select, row.relname !== "battle_answers");
    assert.equal(row.can_write, false);
    assert.equal(row.anon, false);
    assert.equal(row.service, row.relname !== "battle_answers");
  }
});

test("a simultaneous cancel and join produces either a cancelled queue or one intact pair", async () => {
  // Clear only the third test student's leftover waiting queue in this isolated DB.
  const waiting = (
    await pool.query(`select p.user_id,p.match_id from battle_match_players p
    join battle_matches m on m.id=p.match_id where m.status='waiting'`)
  ).rows;
  for (const p of waiting)
    await serverCall("select battle_cancel_queue($1,$2)", [
      p.user_id,
      p.match_id,
    ]);
  const D = ids[3];
  const queued = (await serverCall("select battle_matchmake($1) as value", [D]))
    .rows[0].value;
  const [cancel, join] = await Promise.all([
    serverCall("select battle_cancel_queue($1,$2) as value", [D, queued]),
    serverCall("select battle_matchmake($1) as value", [A]),
  ]);
  assert.equal(cancel.rows[0].value, queued);
  const state = await scalar("select battle_snapshot($1,$2) as value", [
    D,
    queued,
  ]);
  if (state.match.status === "cancelled") {
    assert.notEqual(join.rows[0].value, queued);
    assert.ok(state.players.every((p) => !p.is_current));
  } else {
    assert.equal(state.match.status, "countdown");
    assert.equal(join.rows[0].value, queued);
    assert.equal(state.players.length, 2);
    assert.ok(state.players.every((p) => p.is_current));
  }
  assert.equal(
    (
      await pool.query(`select user_id from battle_match_players
    where is_current group by user_id having count(*)>1`)
    ).rows.length,
    0,
  );
});

async function rankedStudent(n) {
  const id =
    `${n}`.repeat(8) +
    "-" +
    `${n}`.repeat(4) +
    "-4" +
    `${n}`.repeat(3) +
    "-8" +
    `${n}`.repeat(3) +
    "-" +
    `${n}`.repeat(12);
  const email = `ranked${n}@school.example`;
  await pool.query(
    "insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",
    [id, email],
  );
  await pool.query(
    "insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",
    [id, JSON.stringify({ email, email_verified: true })],
  );
  await pool.query("insert into auth.sessions values($1,$2)", [
    `aaaaaaaa${id.slice(8)}`,
    id,
  ]);
  await pool.query(
    "insert into profiles(id,email,real_name,nickname,onboarding_completed) values($1,$2,'Fixture Student',$3,true)",
    [id, email, `Ranked_${n}`],
  );
  return id;
}
async function newRankedPair(a, b) {
  const waiting = (
    await pool.query(
      "select p.user_id,p.match_id from battle_match_players p join battle_matches m on m.id=p.match_id where m.status='waiting'",
    )
  ).rows;
  for (const p of waiting)
    await serverCall("select battle_cancel_queue($1,$2)", [
      p.user_id,
      p.match_id,
    ]);
  const id = (await serverCall("select battle_matchmake($1) as value", [a]))
    .rows[0].value;
  assert.equal(
    (await serverCall("select battle_matchmake($1) as value", [b])).rows[0]
      .value,
    id,
  );
  await pool.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [id],
  );
  for (const user of [a, b])
    for (let q = 1; q <= 4; q++)
      await serverCall("select battle_submit_answer($1,$2,$3,'B',$4)", [
        user,
        id,
        `battle-q${q}`,
        user === a,
      ]);
  await serverCall("select battle_submit_answer($1,$2,'battle-q5','B',true)", [
    a,
    id,
  ]);
  return id;
}
async function heldRankLock() {
  const c = await pool.connect();
  await c.query(
    "begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0))",
  );
  return c;
}
async function rankWaiters(count) {
  const deadline = Date.now() + 5000;
  let observed = 0;
  while (Date.now() < deadline) {
    observed = Number(
      (
        await pool.query(
          "select count(*) from pg_stat_activity where wait_event_type='Lock' and wait_event='advisory' and (query like 'select battle_submit_answer%' or query like 'select ranked_rollover%')",
        )
      ).rows[0].count,
    );
    if (observed >= count) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(
    observed,
    count,
    "Independent backends must actually contend on season lock",
  );
}
test("simultaneous completions in two matches serialize RP exactly once without losing either update", async () => {
  const [e, f, g, h] = await Promise.all([5, 6, 7, 8].map(rankedStudent));
  const first = await newRankedPair(e, f),
    second = await newRankedPair(g, h);
  const blocker = await heldRankLock();
  const calls = [
    serverCall("select battle_submit_answer($1,$2,'battle-q5','B',false)", [
      f,
      first,
    ]),
    serverCall("select battle_submit_answer($1,$2,'battle-q5','B',false)", [
      h,
      second,
    ]),
  ];
  try {
    await rankWaiters(2);
  } finally {
    await blocker.query("commit");
    blocker.release();
  }
  await Promise.all(calls);
  const rows = (
    await pool.query(
      "select user_id,rp,matches from private.ranked_players where user_id=any($1::uuid[])",
      [[e, f, g, h]],
    )
  ).rows;
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(row.matches, 1);
    assert.equal(row.rp, [e, g].includes(row.user_id) ? 1012 : 988);
  }
  for (const id of [first, second])
    await pool.query("select private.finalize_battle($1)", [id]);
  assert.equal(
    Number(
      (
        await pool.query(
          "select count(*) from private.ranked_results where match_id=any($1::uuid[])",
          [[first, second]],
        )
      ).rows[0].count,
    ),
    2,
  );
});
test("rollover racing a blocked final answer assigns it to the server month after the lock, preserving the archive", async () => {
  const year = new Date().getUTCFullYear() + 1,
    before = `${year}-10-31T14:59:59.999Z`,
    after = `${year}-10-31T15:00:00.000Z`;
  const setClock = async (stamp) =>
    pool.query(
      `create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select '${stamp}'::timestamptz$$`,
    );
  await setClock(before);
  await serverCall("select ranked_rollover()");
  const i = await rankedStudent(9),
    j = await rankedStudent(0);
  const match = await newRankedPair(i, j);
  const blocker = await heldRankLock();
  await setClock(after);
  const rollover = serverCall("select ranked_rollover()");
  const finish = serverCall(
    "select battle_submit_answer($1,$2,'battle-q5','B',false)",
    [j, match],
  );
  try {
    await rankWaiters(2);
  } finally {
    await blocker.query("commit");
    blocker.release();
  }
  await Promise.all([rollover, finish]);
  assert.equal(
    (
      await pool.query(
        "select season_id::text from private.ranked_results where match_id=$1",
        [match],
      )
    ).rows[0].season_id,
    `${year}-11-01`,
  );
  assert.equal(
    Number(
      (
        await pool.query(
          "select count(*) from private.ranked_snapshots where season_id=$1 and user_id=any($2::uuid[])",
          [`${year}-10-01`, [i, j]],
        )
      ).rows[0].count,
    ),
    0,
  );
  assert.ok(
    (
      await pool.query("select finalized_at from ranked_seasons where id=$1", [
        `${year}-10-01`,
      ])
    ).rows[0].finalized_at,
  );
});

test("concurrent restoration of expired queues shares queue-before-match lock order", async () => {
  const pending = (await pool.query("select user_id,match_id from battle_match_players where is_current")).rows;
  for (const p of pending) await serverCall("select battle_cancel_queue($1,$2)", [p.user_id,p.match_id]);
  // Fresh accounts keep this expiry test independent of the prior rematch race winner.
  const players = await Promise.all(["a","b"].map(rankedStudent));
  const queues = [];
  for (const player of players) {
    const match = (await pool.query("insert into battle_matches(created_at) values(clock_timestamp()-interval '16 minutes') returning id")).rows[0].id;
    await pool.query("insert into battle_match_players(match_id,user_id,player_slot) values($1,$2,1)", [match,player]);
    queues.push(match);
  }
  const beforeCount = Number((await pool.query("select count(*) from private.ranked_results")).rows[0].count);
  const blocker = await pool.connect();
  await blocker.query("begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))");
  const calls = players.map((p,i)=>serverCall("select battle_snapshot($1,$2) as value", [p,queues[i]]));
  try {
    const deadline = Date.now()+5000;
    let observed = 0;
    while(Date.now()<deadline) {
      observed = Number((await pool.query("select count(*) from pg_stat_activity where wait_event_type='Lock' and wait_event='advisory' and query like 'select battle_snapshot%'")).rows[0].count);
      if(observed===2) break;
      await new Promise(r=>setTimeout(r,10));
    }
    assert.equal(observed,2,"Both independent restoration requests must contend on the queue lock");
  } finally { await blocker.query("commit"); blocker.release(); }
  const snapshots = await Promise.all(calls);
  for (const snapshot of snapshots) assert.equal(snapshot.rows[0].value.match.status,"cancelled");
  assert.equal(Number((await pool.query("select count(*) from battle_match_players where match_id=any($1::uuid[]) and is_current",[queues])).rows[0].count),0);
  assert.equal(Number((await pool.query("select count(*) from private.ranked_results")).rows[0].count),beforeCount);
});

// Time Attack tests use only synthetic users in the same guarded localhost database.
const taUsers = [1,2,3].map(n=>`70000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
async function taClock(stamp) {
  assert.match(stamp,/^2095-01-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/);
  await pool.query(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select '${stamp}'::timestamptz$$`);
}
async function taCall(user,action,payload={}) {
 return (await serverCall('select arena_time_request($1,$2,$3::jsonb) as value',[user,action,JSON.stringify(payload)])).rows[0].value;
}
async function taInit() {
 for(const[n,id]of taUsers.entries()) {
  await pool.query("insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",[id,`timefixture${n}@school.example`]);
  await pool.query("insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",[id,JSON.stringify({email:`timefixture${n}@school.example`,email_verified:true})]);
  await pool.query('insert into auth.sessions values($1,$2)',[`aaaaaaaa${id.slice(8)}`,id]);
  await pool.query("insert into profiles(id,email,real_name,nickname,onboarding_completed) values($1,$2,'Time Fixture',$3,true)",[id,`timefixture${n}@school.example`,`Time_${n}`]);
 }
}
async function taActive(day) {
 await taClock(`2095-01-${day}T00:00:00Z`);
 const pending=(await pool.query('select user_id,match_id from arena_time_players where is_current')).rows;
 for(const p of pending)await taCall(p.user_id,'leave',{match_id:p.match_id});
 let s=await taCall(taUsers[0],'matchmake',{mode:'items',duration_seconds:180});
 await taCall(taUsers[1],'matchmake',{mode:'items',duration_seconds:180});
 await taCall(taUsers[0],'ready',{match_id:s.match.id});
 await taCall(taUsers[1],'ready',{match_id:s.match.id});
 await taClock(`2095-01-${day}T00:00:03Z`);s=await taCall(taUsers[0],'restore');await taCall(taUsers[1],'restore');
 return s;
}
async function taBlocked(id) {const c=await pool.connect();await c.query('begin');await c.query('select id from arena_time_matches where id=$1 for update',[id]);return c;}
async function taWaiters(count) {
 const deadline=Date.now()+5000;let observed=0;
 while(Date.now()<deadline){observed=Number((await pool.query("select count(*) from pg_stat_activity where wait_event_type='Lock' and query like 'select arena_time_request%'")).rows[0].count);if(observed===count)break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(observed,count,'Separate Time Attack backends must actually wait on the held lock');
}
async function taItem(match,user,kind) {return (await pool.query('insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,$3,private.arena_time_now()) returning id',[match,user,kind])).rows[0].id;}
async function taAnswerCommand(user) {
 const s=await taCall(user,'restore');const q=s.question;
 const r=(await pool.query('select i.choice_ids,b.correct_answer from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1',[q.instance_id])).rows[0];
 return {match_id:s.match.id,instance_id:q.instance_id,choice_id:r.choice_ids[r.correct_answer]};
}
test('Time Attack queue contenders cannot pair one waiting student twice under a real held lock',async()=>{
 await taInit();await taClock('2095-01-01T00:00:00Z');
 const first=await taCall(taUsers[0],'matchmake',{mode:'items',duration_seconds:180});
 const blocker=await pool.connect();await blocker.query("begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))");
 const calls=Promise.all(taUsers.slice(1).map(u=>taCall(u,'matchmake',{mode:'items',duration_seconds:180})));
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 const paired=await calls;assert.equal(paired.filter(s=>s.match.id===first.match.id).length,1);
 assert.equal(Number((await pool.query('select count(*) from arena_time_players where match_id=$1',[first.match.id])).rows[0].count),2);
});
test('simultaneous duplicate Time Attack answers add score and charge exactly once',async()=>{
 const s=await taActive('02');const command=await taAnswerCommand(taUsers[0]);await taClock('2095-01-02T00:00:04Z');
 const blocker=await taBlocked(s.match.id);const calls=Promise.allSettled([taCall(taUsers[0],'answer',command),taCall(taUsers[0],'answer',command)]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 const outcome=await calls;assert.equal(outcome.filter(r=>r.status==='fulfilled').length,1);
 const after=await taCall(taUsers[0],'restore');assert.equal(after.players[0].score,100);assert.equal(after.players[0].attempted,1);assert.equal(after.own.charge,40);
});
test('duplicate item activation consumes one real inventory row and produces one effect event',async()=>{
 const s=await taActive('03');const id=await taItem(s.match.id,taUsers[0],'blackout');const blocker=await taBlocked(s.match.id);
 const calls=Promise.allSettled([taCall(taUsers[0],'item',{match_id:s.match.id,item_id:id}),taCall(taUsers[0],'item',{match_id:s.match.id,item_id:id})]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 assert.equal((await calls).filter(r=>r.status==='fulfilled').length,1);
 const b=await taCall(taUsers[1],'restore');assert.equal(b.own.effect.kind,'blackout');
 assert.equal(Number((await pool.query("select count(*) from private.arena_time_events where match_id=$1 and kind='item_used' and item_kind='blackout'",[s.match.id])).rows[0].count),1);
});
test('two simultaneous offensive items cannot stack or consume the rejected attack',async()=>{
 const s=await taActive('04');const first=await taItem(s.match.id,taUsers[0],'blackout'),second=await taItem(s.match.id,taUsers[0],'shuffle');const blocker=await taBlocked(s.match.id);
 const calls=Promise.allSettled([taCall(taUsers[0],'item',{match_id:s.match.id,item_id:first}),taCall(taUsers[0],'item',{match_id:s.match.id,item_id:second})]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 assert.equal((await calls).filter(r=>r.status==='fulfilled').length,1);
 assert.equal(Number((await pool.query('select count(*) from private.arena_time_items where match_id=$1 and consumed_at is not null',[s.match.id])).rows[0].count),1);
 const state=await taCall(taUsers[1],'restore');assert.ok(state.own.effect);assert.equal(state.players[0].score,0);assert.equal(state.players[1].score,0);
});
test('answer racing Shuffle grades the stable choice identity regardless of serialization order',async()=>{
 const s=await taActive('05');const command=await taAnswerCommand(taUsers[1]),id=await taItem(s.match.id,taUsers[0],'shuffle');await taClock('2095-01-05T00:00:04Z');const blocker=await taBlocked(s.match.id);
 const calls=Promise.all([taCall(taUsers[0],'item',{match_id:s.match.id,item_id:id}),taCall(taUsers[1],'answer',command)]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 await calls;const b=await taCall(taUsers[1],'restore');assert.equal(b.players.find(p=>p.user_id===taUsers[1]).score,100);assert.equal(b.players.find(p=>p.user_id===taUsers[1]).attempted,1);
});
test('deadline racing answer and result restoration cannot score late or double-award XP',async()=>{
 let s=await taActive('06');let second=4;
 for(let n=0;n<5;n++)for(const user of taUsers.slice(0,2)){const command=await taAnswerCommand(user);await taClock(`2095-01-06T00:00:${String(second++).padStart(2,'0')}Z`);s=await taCall(user,'answer',command);}
 const command=await taAnswerCommand(taUsers[1]);const before=(await pool.query('select id,total_xp from profiles where id=any($1::uuid[])',[taUsers.slice(0,2)])).rows;
 const blocker=await taBlocked(s.match.id);await taClock('2095-01-06T00:03:03Z');await pool.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match.id]);
 const calls=Promise.all([taCall(taUsers[0],'restore'),taCall(taUsers[1],'answer',command)]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 const outcomes=await calls;assert.ok(outcomes.every(x=>x.match.status==='completed'));assert.equal(outcomes[1].rejection,'Match has ended');
 assert.equal(outcomes[0].match.result.winner,null);assert.ok(outcomes[0].match.result.players.every(p=>p.score===500));await taCall(taUsers[0],'restore');
 const after=(await pool.query('select id,total_xp from profiles where id=any($1::uuid[])',[taUsers.slice(0,2)])).rows;for(const p of after)assert.equal(p.total_xp-before.find(x=>x.id===p.id).total_xp,75);
});
test('two attacks racing a single Reflect consume one attack and one Reflect, never bounce',async()=>{
 const s=await taActive('08');const defender=taUsers[1],attacker=taUsers[0];
 await taCall(defender,'item',{match_id:s.match.id,item_id:await taItem(s.match.id,defender,'reflect')});
 const first=await taItem(s.match.id,attacker,'blackout'),second=await taItem(s.match.id,attacker,'shuffle');const blocker=await taBlocked(s.match.id);
 const calls=Promise.allSettled([taCall(attacker,'item',{match_id:s.match.id,item_id:first}),taCall(attacker,'item',{match_id:s.match.id,item_id:second})]);
 try{await taWaiters(2);}finally{await blocker.query('commit');blocker.release();}
 assert.equal((await calls).filter(x=>x.status==='fulfilled').length,1);
 const a=await taCall(attacker,'restore'),b=await taCall(defender,'restore');assert.ok(a.own.effect);assert.equal(b.own.reflect,false);assert.equal(b.own.effect,null);
 assert.equal(b.events.filter(e=>e.kind==='attack_reflected').length,1);assert.equal(a.players.find(p=>p.user_id===attacker).items_used,1);
});

test('classic and Time Attack simultaneous claims share one global queue lock',async()=>{
 await taClock('2095-01-07T00:00:00Z');
 const user=taUsers[0];const blocker=await pool.connect();await blocker.query("begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))");
 const calls=Promise.allSettled([taCall(user,'matchmake',{mode:'normal',duration_seconds:180}),serverCall('select battle_matchmake($1)',[user])]);
 try{const deadline=Date.now()+5000;let n=0;while(Date.now()<deadline){n=Number((await pool.query("select count(*) from pg_stat_activity where wait_event_type='Lock' and (query like 'select arena_time_request%' or query like 'select battle_matchmake%')")).rows[0].count);if(n===2)break;await new Promise(r=>setTimeout(r,10));}assert.equal(n,2);}finally{await blocker.query('commit');blocker.release();}
 assert.equal((await calls).filter(r=>r.status==='fulfilled').length,1);
 assert.equal(Number((await pool.query('select (select count(*) from battle_match_players where user_id=$1 and is_current)+(select count(*) from arena_time_players where user_id=$1 and is_current) as n',[user])).rows[0].n),1);
});

// Upgrade the historical regression fixture, then exercise the CURRENT two-mode
// architecture on real connections. No legacy write permission is restored here.
test('unified cutover snapshots competitive rows without modifying permanent progression or completed history',async()=>{
  for(const p of (await pool.query('select user_id,match_id from arena_time_players where is_current')).rows)
    await taCall(p.user_id,'leave',{match_id:p.match_id});
  const before=(await pool.query("select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'')) as profiles,(select count(*) from user_achievements) as achievements from profiles p")).rows[0];
  const completed=Number((await pool.query("select count(*) from battle_matches where result_finalized")).rows[0].count);
  await pool.query(await readFile(new URL(`../supabase/migrations/${unifiedCutover}`,import.meta.url),'utf8'));
  await pool.query(await readFile(new URL('../supabase/migrations/20261031020418_ranked_pair_daily_ten.sql',import.meta.url),'utf8'));
  await taClock('2095-01-10T00:00:00Z');
  await pool.query("create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$");
  const reset=(await pool.query("select private.activate_unified_ranked_test('2095-01-01','RESET CURRENT TEST SEASON TO ZERO') as value")).rows[0].value;
  assert.equal(reset.season,'2095-01-01');
  const after=(await pool.query("select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'')) as profiles,(select count(*) from user_achievements) as achievements from profiles p")).rows[0];
  assert.deepEqual(after,before);assert.equal(Number((await pool.query("select count(*) from battle_matches where result_finalized")).rows[0].count),completed);
  assert.equal((await pool.query("select bool_and(rp=0 and matches=0) as value from private.ranked_players where season_id='2095-01-01'")).rows[0].value??true,true);
  await assert.rejects(()=>serverCall('select battle_matchmake($1)',[A]),/permission denied/);
});
async function unifiedActive(mode,users,day='10') {
  await taClock(`2095-01-${day}T00:00:00Z`);
  let s=await taCall(users[0],'matchmake',{mode,duration_seconds:180});await taCall(users[1],'matchmake',{mode,duration_seconds:180});
  await taCall(users[0],'ready',{match_id:s.match.id});await taCall(users[1],'ready',{match_id:s.match.id});
  await taClock(`2095-01-${day}T00:00:03Z`);s=await taCall(users[0],'restore');await taCall(users[1],'restore');return s;
}
async function unifiedEngage(s,users,day='10') {
  let second=4;for(let n=0;n<5;n++)for(const user of users) {
    const command=await taAnswerCommand(user);await taClock(`2095-01-${day}T00:00:${String(second++).padStart(2,'0')}Z`);await taCall(user,'answer',command);
  }
}
for(const [index,mode] of ['normal','items'].entries()) test(`${mode}: simultaneous final restores and a late answer finalize one ranked result and one XP award`,async()=>{
  const day=String(11+index);let s=await unifiedActive(mode,taUsers.slice(0,2),day);await unifiedEngage(s,taUsers.slice(0,2),day);
  const command=await taAnswerCommand(taUsers[0]);
  const before=(await pool.query('select id,total_xp from profiles where id=any($1::uuid[])',[taUsers.slice(0,2)])).rows;
  const lock=await taBlocked(s.match.id);await taClock(`2095-01-${day}T00:03:03Z`);await pool.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match.id]);
  const calls=Promise.all([taCall(taUsers[0],'restore'),taCall(taUsers[1],'restore'),taCall(taUsers[0],'answer',command)]);
  try{await taWaiters(3);}finally{await lock.query('commit');lock.release();}
  const results=await calls;assert.ok(results.every(r=>r.match.result.ranked.counted));assert.equal(results[2].rejection,'Match has ended');
  assert.equal(Number((await pool.query('select count(*) from private.ranked_results where match_id=$1',[s.match.id])).rows[0].count),1);
  const after=(await pool.query('select id,total_xp from profiles where id=any($1::uuid[])',[taUsers.slice(0,2)])).rows;for(const p of after)assert.equal(p.total_xp-before.find(x=>x.id===p.id).total_xp,75);
  const standings=(await pool.query("select rp,matches,draws from private.ranked_players where season_id='2095-01-01' and user_id=any($1::uuid[]) order by user_id",[taUsers.slice(0,2)])).rows;
  assert.ok(standings.every(p=>p.rp===0&&p.matches===index+1&&p.draws===index+1));
});
test('two concurrent ranked modes serialize the same season ledger without cross-match deadlocks',async()=>{
  const groups=[taUsers.slice(0,2),[A,B]];
  const first=await unifiedActive('normal',groups[0],'13'),second=await unifiedActive('items',groups[1],'13');
  await unifiedEngage(first,groups[0],'13');await unifiedEngage(second,groups[1],'13');
  await taClock('2095-01-13T00:03:03Z');await pool.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=any($1::uuid[])',[[first.match.id,second.match.id]]);
  const lock=await pool.connect();await lock.query("begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0))");
  const calls=Promise.all([taCall(groups[0][0],'restore'),taCall(groups[1][0],'restore')]);
  try{await taWaiters(2);}finally{await lock.query('commit');lock.release();}
  const results=await calls;assert.ok(results.every(r=>r.match.result.ranked.counted));assert.equal(Number((await pool.query('select count(*) from private.ranked_results where match_id=any($1::uuid[])',[[first.match.id,second.match.id]])).rows[0].count),2);
});
test('simultaneous ranked rematch requests require consent and create exactly one same-mode game',async()=>{
  let s=await unifiedActive('items',taUsers.slice(0,2),'14');await unifiedEngage(s,taUsers.slice(0,2),'14');await taClock('2095-01-14T00:03:03Z');await pool.query('update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1',[s.match.id]);s=await taCall(taUsers[0],'restore');
  const lock=await pool.connect();await lock.query("begin;select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0))");
  const calls=Promise.all(taUsers.slice(0,2).map(user=>taCall(user,'rematch',{match_id:s.match.id,decision:'request'})));
  try{await taWaiters(2);}finally{await lock.query('commit');lock.release();}
  await calls;const after=await taCall(taUsers[0],'restore');assert.notEqual(after.match.id,s.match.id);assert.equal(after.match.mode,'items');assert.equal(after.match.status,'countdown');
  assert.equal((await taCall(taUsers[1],'restore')).match.id,after.match.id);assert.equal(Number((await pool.query('select count(*) from arena_time_rematches where source_match_id=$1 and status=\'accepted\'',[s.match.id])).rows[0].count),1);
});
