import { installRankedClock, passRankedPenalty } from "./helpers/ranked-clock";
import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { battleQuestions } from "../src/features/battle/questions/catalog";
import {
  normalizeAnswer,
  parseNumericAnswer,
} from "../src/features/battle/questions/normalize";
import {
  validateBattleBody,
  readBattleBody,
} from "../src/features/battle/request";
import type { MatchRow, MatchPlayerRow } from "../src/features/battle/types";
const db = new PGlite();
const A = "11111111-1111-4111-8111-111111111111",
  B = "22222222-2222-4222-8222-222222222222",
  C = "33333333-3333-4333-8333-333333333333",
  D = "44444444-4444-4444-8444-444444444444",
  OUT = "55555555-5555-4555-8555-555555555555";
const session = (id: string) => `aaaaaaaa${id.slice(8)}`;
type Snapshot = { match: MatchRow | null; players: MatchPlayerRow[] };
async function scalar<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
}
const pair = async () => {
  const id = await scalar<string>("select battle_matchmake($1) as value", [A]);
  assert.equal(
    await scalar<string>("select battle_matchmake($1) as value", [B]),
    id,
  );
  return id;
};
const snap = (id: string, match?: string) =>
  scalar<Snapshot>("select battle_snapshot($1,$2) as value", [
    id,
    match ?? null,
  ]);
async function activate(match: string) {
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [match],
  );
  return snap(A, match);
}
const submit = async (id: string, match: string, q: number, correct = true) => {
  await passRankedPenalty(db, id, match);
  return db.query("select battle_submit_answer($1,$2,$3,'A',$4)", [
    id,
    match,
    `battle-q${q}`,
    correct,
  ]);
};
async function finish(id: string, match: string, score: number) {
  for (let q = 1; q <= 5; q++) await submit(id, match, q, q <= score);
}
async function asUser<T>(id: string | null, fn: () => Promise<T>) {
  await db.exec(
    `savepoint user_scope;set local role ${id ? "authenticated" : "anon"}`,
  );
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: id,
      session_id: id ? session(id) : null,
      amr: [{ method: "oauth" }],
    }),
  ]);
  try {
    return await fn();
  } finally {
    await db.exec(
      "rollback to savepoint user_scope;release savepoint user_scope",
    );
  }
}
before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
 create table auth.identities(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users,provider text,identity_data jsonb);
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 grant usage on schema auth,public,storage to anon,authenticated,service_role;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,unique(bucket_id,name));alter table storage.objects enable row level security;
 `);
  for (const file of (
    await readdir(new URL("../supabase/migrations/", import.meta.url))
  ).sort().filter(file => file < '20261124142105_ranked_competitive_integrity.sql' && !file.endsWith('_answer_streak_multiplier.sql') && !file.endsWith('_automatic_shield_attack_sync.sql') && !file.endsWith('_retire_freeze.sql') && !file.endsWith('_public_google_registration.sql')))
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  for (const [n, id] of [A, B, C, D, OUT].entries()) {
    const email = `student${n}@${id === OUT ? "example.com" : "school.example"}`;
    await db.query(
      "insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",
      [id, email],
    );
    await db.query(
      "insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",
      [id, JSON.stringify({ email, email_verified: true })],
    );
    await db.query("insert into auth.sessions values($1,$2)", [
      session(id),
      id,
    ]);
    await db.query(
      "insert into profiles(id,email,real_name,nickname,onboarding_completed) values($1,$2,'Test Student',$3,true)",
      [id, email, `Student_${n}`],
    );
  }
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await installRankedClock(db);
});
afterEach(() => db.exec("rollback"));

test("public catalog has fixed q1-q5 image paths, unique IDs, dimensions and no answers", async () => {
  assert.deepEqual(
    battleQuestions.map((q) => q.id),
    [1, 2, 3, 4, 5].map((n) => `battle-q${n}`),
  );
  for (const [i, q] of battleQuestions.entries()) {
    assert.equal(q.imageSrc, `/battle/questions/q${i + 1}.png`);
    assert.equal(q.order, i + 1);
    assert.ok(q.width > 0 && q.height > 0);
    await access(new URL(`../public${q.imageSrc}`, import.meta.url));
  }
  assert.doesNotMatch(
    JSON.stringify(battleQuestions),
    /correct|answerKey|TODO/,
  );
});
test("numeric normalization rejects expressions, malformed and nonfinite values", () => {
  for (const value of ["8", "8.0", " 8 "])
    assert.equal(normalizeAnswer("numeric", value), "8");
  assert.equal(parseNumericAnswer(".5"), 0.5);
  assert.equal(parseNumericAnswer("1e-3"), 0.001);
  for (const value of [
    "",
    "NaN",
    "Infinity",
    "0x10",
    "1/2",
    "1,000",
    "2abc",
    "1e999",
  ])
    assert.equal(parseNumericAnswer(value), null);
  assert.equal(normalizeAnswer("multiple-choice", " c "), "C");
  assert.equal(normalizeAnswer("multiple-choice", "E"), null);
});
test("server-only grading uses configured answers, refuses TODO and detects missing images", () => {
  const run = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
 import assert from 'node:assert/strict';import {assertAnswerKeyConfigured} from './src/features/battle/questions/answer-key.server.ts';
 import {gradeAnswer,assertQuestionsReady} from './src/features/battle/questions/validate-answer.server.ts';
 assert.throws(()=>assertAnswerKeyConfigured({}),/not configured/);assert.throws(()=>assertAnswerKeyConfigured({'battle-q1':'TODO'}),/not configured/);
 delete process.env.CLASSIC_BATTLE_ANSWER_KEY_JSON;
 assert.throws(()=>gradeAnswer('battle-q1','D'),/not configured/);
 process.env.CLASSIC_BATTLE_ANSWER_KEY_JSON=JSON.stringify(Object.fromEntries(Array.from({length:5},(_,i)=>['battle-q'+(i+1),'D'])));
 for(const [i,v]of Array(5).fill('D').entries()){assert.equal(gradeAnswer('battle-q'+(i+1),v.toLowerCase()).correct,true);assert.equal(gradeAnswer('battle-q'+(i+1),'A').correct,false);}
 assert.throws(()=>gradeAnswer('battle-q1','E'),/Invalid/);await assertQuestionsReady();
 process.chdir('/tmp');await assert.rejects(assertQuestionsReady(),/ENOENT/);
 `,
    ],
    { cwd: process.cwd(), encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
});
test("HTTP contract rejects forged score, user ID, correctness and malformed identities", async () => {
  const valid = { matchId: A, questionId: "battle-q1", submittedAnswer: "B" };
  assert.deepEqual(validateBattleBody("answer", valid), valid);
  for (const field of [
    "isCorrect",
    "is_correct",
    "correctCount",
    "correct_count",
    "winner",
    "ratingChange",
    "userId",
    "user_id",
    "submitted_at",
    "finished_at",
    "elapsedMs",
  ])
    assert.throws(() =>
      validateBattleBody("answer", { ...valid, [field]: 123 }),
    );
  assert.throws(() =>
    validateBattleBody("answer", { ...valid, matchId: "bad" }),
  );
  assert.throws(() =>
    validateBattleBody("answer", { ...valid, questionId: "battle-q6" }),
  );
  assert.throws(() => validateBattleBody("matchmake", { userId: A }));
  await assert.rejects(
    readBattleBody(
      new Request("https://example.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: " ".repeat(2049),
      }),
    ),
    /too large/,
  );
});

test("a profile update failure rolls back the final answer, both stats and the match together", async () => {
  const id = await pair();
  await activate(id);
  await db.query("update profiles set wins=2147483647 where id=$1", [A]);
  await finish(A, id, 5);
  for (let q = 1; q < 5; q++) await submit(B, id, q, false);
  const beforeMatch = await snap(A, id);
  const beforeStats = (
    await db.query(
      "select id,rating,wins,losses,current_streak,best_streak from profiles order by id",
    )
  ).rows;
  await db.exec("savepoint failed_finalize");
  await assert.rejects(submit(B, id, 5, false), /out of range/);
  await db.exec("rollback to failed_finalize");
  const afterMatch = await snap(A, id);
  assert.deepEqual(afterMatch.match, beforeMatch.match);
  assert.deepEqual(afterMatch.players, beforeMatch.players);
  assert.deepEqual(
    (
      await db.query(
        "select id,rating,wins,losses,current_streak,best_streak from profiles order by id",
      )
    ).rows,
    beforeStats,
  );
  assert.equal(
    await scalar<number>(
      "select count(*)::int as value from private.battle_answers where match_id=$1",
      [id],
    ),
    9,
  );
});

test("revoked sessions cannot use membership RLS and every browser RPC privilege is constrained", async () => {
  const id = await pair();
  await db.query("delete from auth.sessions where user_id=$1", [A]);
  assert.equal(
    (await asUser(A, () => db.query("select * from battle_matches"))).rows
      .length,
    0,
  );
  assert.equal(
    await asUser(A, () =>
      scalar<boolean>("select battle_is_member($1) as value", [id]),
    ),
    false,
  );
  for (const actor of [B, C, null]) {
    for (const sql of [
      "select battle_snapshot($1,$2)",
      "select battle_cancel_queue($1,$2)",
    ])
      await assert.rejects(
        asUser(actor, () => db.query(sql, [A, id])),
        /permission denied/,
      );
    await assert.rejects(
      asUser(actor, () =>
        db.query(
          "update battle_match_players set submitted_count=5,finished_at=now()",
        ),
      ),
      /permission denied/,
    );
    await assert.rejects(
      asUser(actor, () => db.query("update profiles set rating=9999,wins=999")),
      /permission denied/,
    );
  }
});
test("first student waits; retries/self-matching restore; second student joins with shared countdown", async () => {
  const id = await scalar<string>("select battle_matchmake($1) as value", [A]);
  assert.equal((await snap(A)).match?.status, "waiting");
  assert.equal(await scalar("select battle_matchmake($1) as value", [A]), id);
  assert.equal((await snap(A)).players.length, 1);
  assert.equal(await scalar("select battle_matchmake($1) as value", [B]), id);
  const a = await snap(A),
    b = await snap(B);
  assert.equal(a.match?.status, "countdown");
  assert.equal(a.match?.started_at, b.match?.started_at);
  assert.deepEqual(
    a.match?.question_ids,
    battleQuestions.map((q) => q.id),
  );
  assert.equal(a.players.length, 2);
  assert.notEqual(a.players[0]?.user_id, a.players[1]?.user_id);
  await assert.rejects(submit(A, id, 1), /not active/);
});
test("concurrent queued calls pair a waiting student once and keep the third in a separate queue", async () => {
  // PGlite serializes SQL calls: this checks concurrent callers and constraints, not multi-connection lock contention.
  const first = await scalar<string>("select battle_matchmake($1) as value", [
    A,
  ]);
  const ids = await Promise.all(
    [B, C].map((id) =>
      scalar<string>("select battle_matchmake($1) as value", [id]),
    ),
  );
  assert.equal(ids.filter((id) => id === first).length, 1);
  assert.equal(new Set(ids).size, 2);
  assert.equal(
    (
      await db.query("select * from battle_match_players where match_id=$1", [
        first,
      ])
    ).rows.length,
    2,
  );
  await db.exec("savepoint invalid_insert");
  await assert.rejects(
    db.query(
      "insert into battle_match_players(match_id,user_id,player_slot) values($1,$2,2)",
      [ids.find((id) => id !== first), A],
    ),
    /unique/,
  );
  await db.exec("rollback to invalid_insert");
  const definition = await scalar<string>(
    "select pg_get_functiondef('public.battle_matchmake(uuid)'::regprocedure) as value",
  );
  assert.match(definition, /pg_advisory_xact_lock/);
});
test("queue cancellation allows another match; cancellation after pairing cannot invalidate opponent's match", async () => {
  const id = await scalar<string>("select battle_matchmake($1) as value", [A]);
  await db.query("select battle_cancel_queue($1,$2)", [A, id]);
  assert.equal((await snap(A, id)).match?.status, "cancelled");
  const next = await pair();
  assert.notEqual(next, id);
  await db.query("select battle_cancel_queue($1,$2)", [A, next]);
  assert.equal((await snap(B, next)).match?.status, "countdown");
});
test("school identity and onboarding are checked by privileged RPCs too", async () => {
  await db.exec("savepoint denied");
  await assert.rejects(
    scalar("select battle_matchmake($1) as value", [OUT]),
    /School access/,
  );
  await db.exec("rollback to denied");
  await db.query("update profiles set onboarding_completed=false where id=$1", [
    C,
  ]);
  await assert.rejects(
    scalar("select battle_matchmake($1) as value", [C]),
    /School access/,
  );
});
test("answer sequence, membership, immutability and restore at Q1/Q3/Q5/finished are authoritative", async () => {
  const id = await pair();
  assert.equal((await activate(id)).match?.status, "active");
  assert.equal(
    (await snap(A, id)).players.find((p) => p.user_id === A)?.submitted_count,
    0,
  );
  for (const [user, q] of [
    [C, 1],
    [A, 2],
  ] as const) {
    await db.exec("savepoint bad");
    await assert.rejects(submit(user, id, q), /denied|out of order/);
    await db.exec("rollback to bad");
  }
  for (const hiddenMatch of [id, D]) {
    await db.exec("savepoint hidden_match");
    await assert.rejects(
      submit(C, hiddenMatch, 1),
      (error: unknown) =>
        !!error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "42501",
    );
    await db.exec("rollback to hidden_match");
  }
  await submit(A, id, 1);
  await db.exec("savepoint duplicate");
  await assert.rejects(submit(A, id, 1), /already answered/);
  await db.exec("rollback to duplicate");
  await submit(A, id, 2);
  assert.equal(
    (await snap(A)).players.find((p) => p.user_id === A)?.submitted_count,
    2,
  );
  await submit(A, id, 3);
  await submit(A, id, 4);
  assert.equal(
    (await snap(A)).players.find((p) => p.user_id === A)?.submitted_count,
    4,
  );
  await submit(A, id, 5);
  const done = await snap(A);
  assert.ok(done.players.find((p) => p.user_id === A)?.finished_at);
  assert.equal(done.match?.status, "active");
  assert.equal(done.match?.result, null);
  assert.doesNotMatch(
    JSON.stringify(done),
    /submitted_answer|is_correct|correct_count|rating_before/,
  );
});
test("RLS only permits participants and blocks all browser mutations and private answers", async () => {
  const id = await pair();
  await activate(id);
  await submit(A, id, 1);
  assert.equal(
    (await asUser(A, () => db.query("select * from battle_matches"))).rows
      .length,
    1,
  );
  assert.equal(
    (await asUser(B, () => db.query("select * from battle_match_players"))).rows
      .length,
    2,
  );
  assert.equal(
    (await asUser(C, () => db.query("select * from battle_matches"))).rows
      .length,
    0,
  );
  for (const actor of [A, C, OUT, null])
    for (const sql of [
      "update battle_matches set status='completed'",
      "delete from battle_match_players",
      "insert into battle_match_players(match_id,user_id,player_slot) values('" +
        id +
        "','" +
        C +
        "',2)",
      "select * from private.battle_answers",
      "select battle_matchmake('" + A + "')",
      "select battle_submit_answer('" +
        B +
        "','" +
        id +
        "','battle-q1','A',true)",
      "select private.finalize_battle('" + id + "')",
    ])
      await assert.rejects(
        asUser(actor, () => db.query(sql)),
        /permission denied/,
      );
  const secured = await db.query<{ relname: string; relrowsecurity: boolean }>(
    "select relname,relrowsecurity from pg_class where relname in ('battle_matches','battle_match_players','battle_answers')",
  );
  assert.equal(secured.rows.length, 3);
  assert.ok(secured.rows.every((r) => r.relrowsecurity));
});
async function finalCase(
  scoreA: number,
  scoreB: number,
  timeA: number,
  timeB: number,
) {
  const id = await pair();
  await activate(id);
  await finish(A, id, scoreA);
  for (let q = 1; q <= 4; q++) await submit(B, id, q, q <= scoreB);
  // Anchor both durations to the fixture clock so a slow runner cannot cross the draw threshold.
  await passRankedPenalty(db, B, id);
  await db.query(
    "update battle_matches set started_at=private.battle_response_clock()-($2::text||' milliseconds')::interval where id=$1",
    [id, timeB],
  );
  await db.query(
    "update battle_match_players set finished_at=(select started_at from battle_matches where id=$1)+($2::text||' milliseconds')::interval where match_id=$1 and user_id=$3",
    [id, timeA, A],
  );
  await db.query("select battle_submit_answer($1,$2,'battle-q5','A',$3)", [
    B, id, scoreB === 5,
  ]);
  return { id, snapshot: await snap(A, id) };
}
test("accuracy outranks time; winner +15, loser -15, streaks persist; finalization is exactly once", async () => {
  const { id, snapshot } = await finalCase(4, 3, 80000, 55000);
  assert.equal(snapshot.match?.winner_user_id, A);
  assert.equal(snapshot.match?.status, "completed");
  const stats = (
    await db.query(
      "select id,rating,wins,losses,current_streak,best_streak from profiles where id in ($1,$2) order by id",
      [A, B],
    )
  ).rows;
  assert.deepEqual(stats, [
    {
      id: A,
      rating: 1015,
      wins: 1,
      losses: 0,
      current_streak: 1,
      best_streak: 1,
    },
    {
      id: B,
      rating: 985,
      wins: 0,
      losses: 1,
      current_streak: 0,
      best_streak: 0,
    },
  ]);
  for (let i = 0; i < 3; i++)
    await db.query("select private.finalize_battle($1)", [id]);
  assert.deepEqual(
    (
      await db.query(
        "select id,rating,wins,losses,current_streak,best_streak from profiles where id in ($1,$2) order by id",
        [A, B],
      )
    ).rows,
    stats,
  );
  const restored = await snap(B);
  assert.deepEqual(restored.match?.result, snapshot.match?.result);
  assert.equal(restored.match?.result_finalized, true);
  assert.ok(restored.players.every((p) => !p.is_current));
  assert.doesNotMatch(
    JSON.stringify(restored),
    /submitted_answer|correctAnswer|answerKey/,
  );
});
test("equal accuracy uses authoritative duration", async () => {
  const { snapshot } = await finalCase(4, 4, 72000, 65000);
  assert.equal(snapshot.match?.winner_user_id, B);
});
test("equal accuracy with <=100ms finish gap is a draw, with zero rating changes and streak reset", async () => {
  await db.query(
    "update profiles set current_streak=3,best_streak=4 where id in ($1,$2)",
    [A, B],
  );
  const { snapshot } = await finalCase(5, 5, 65000, 65000);
  assert.equal(snapshot.match?.winner_user_id, null);
  assert.ok(
    snapshot.match?.result?.players.every(
      (p) => p.rating_before === p.rating_after,
    ),
  );
  assert.deepEqual(
    (
      await db.query(
        "select rating,wins,losses,current_streak,best_streak from profiles where id=$1",
        [A],
      )
    ).rows[0],
    { rating: 1000, wins: 0, losses: 0, current_streak: 0, best_streak: 4 },
  );
});
test("Battle Again creates new state without overwriting completed result; completed answers remain immutable", async () => {
  const { id, snapshot } = await finalCase(5, 0, 10000, 15000);
  const next = await scalar<string>("select battle_matchmake($1) as value", [
    A,
  ]);
  assert.notEqual(next, id);
  assert.deepEqual((await snap(A, id)).match?.result, snapshot.match?.result);
  await db.exec("savepoint late");
  await assert.rejects(submit(A, id, 5), /not active/);
  await db.exec("rollback to late");
});
