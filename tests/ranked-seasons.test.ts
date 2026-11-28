import { installRankedClock, passRankedPenalty } from "./helpers/ranked-clock";
import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { setupBattleDb, A, B, C, OUT, sessionId } from "./helpers/battle-db";
import {
  seasonIdAt,
  seasonBounds,
  eloDelta,
} from "../src/features/seasons/rules";
import { csvCell, seasonCsv } from "../src/features/seasons/csv";
import type {
  SeasonBoard,
  ExportSeasonBoard,
} from "../src/features/seasons/types";
const db = new PGlite();
before(() => setupBattleDb(db));
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await installRankedClock(db);
  await clock("2090-10-10T12:00:00Z");
});
afterEach(() => db.exec("rollback"));
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
async function clock(iso: string) {
  const stamp = new Date(iso).toISOString();
  await db.exec(
    `create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select '${stamp}'::timestamptz$$`,
  );
}
async function actor<T>(id: string, sql: string, args: unknown[] = []) {
  await db.exec("savepoint actor_call");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: id,
        session_id: sessionId(id),
        amr: [{ method: "oauth" }],
      }),
    ]);
    await db.exec("set local role authenticated");
    const value = await scalar<T>(sql, args);
    await db.exec("reset role;release savepoint actor_call");
    return value;
  } catch (e) {
    await db.exec(
      "rollback to savepoint actor_call;reset role;release savepoint actor_call",
    );
    throw e;
  }
}
const board = (id = A, season?: string) =>
  actor<SeasonBoard>(id, "select ranked_board($1) as value", [season ?? null]);
async function complete(a = A, b = B, draw = false) {
  const id = await scalar<string>("select battle_matchmake($1) as value", [a]);
  assert.equal(await scalar("select battle_matchmake($1) as value", [b]), id);
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [id],
  );
  // Equal accuracy alone is not a draw: the existing engine also requires
  // finishes within 100 ms. Freeze only this disposable draw fixture's clock
  // so sequential submissions cannot become a win under CPU/IPC load.
  if (draw)
    await db.exec(`create or replace function private.battle_response_clock() returns timestamptz language sql volatile set search_path='' as $$
      select started_at+interval '1 second' from public.battle_matches where id='${id}'::uuid
    $$`);
  for (const user of [a, b])
    for (let i = 1; i <= 5; i++) {
      await passRankedPenalty(db, user, id);
      await db.query("select battle_submit_answer($1,$2,$3,'B',$4)", [
        user,
        id,
        `battle-q${i}`,
        draw || user === a,
      ]);
    }
  if (draw) await installRankedClock(db);
  return id;
}
async function teacher() {
  await db.query("update profiles set role='admin' where id=$1", [C]);
}
async function configure(min = 10, opponents = 2, approved = false) {
  await teacher();
  await actor(C, "select ranked_configure(3,$1,$2,$3,$4) as value", [
    min,
    opponents,
    approved,
    "Reviewed by fixture teacher",
  ]);
}

test("KST monthly boundaries include UTC day-before midnight, December rollover and leap February", () => {
  assert.equal(seasonIdAt(new Date("2026-10-31T14:59:59.999Z")), "2026-10-01");
  assert.equal(seasonIdAt(new Date("2026-10-31T15:00:00Z")), "2026-11-01");
  assert.equal(seasonIdAt(new Date("2026-12-31T15:00:00Z")), "2027-01-01");
  assert.equal(
    seasonBounds("2028-02-01").end.toISOString(),
    "2028-02-29T15:00:00.000Z",
  );
});
test("SQL Elo matches reference math, including equal opponents, upset and draws", async () => {
  for (const a of [0, 800, 1000, 1200])
    for (const b of [800, 1000, 1400])
      for (const score of [0, 0.5, 1] as const)
        assert.equal(
          await scalar(
            "select private.ranked_elo_delta($1,$2,$3,24) as value",
            [a, b, score],
          ),
          eloDelta(a, b, score),
        );
  assert.equal(eloDelta(1000, 1000, 1), 12);
  assert.ok(eloDelta(800, 1400, 1) > eloDelta(1400, 800, 1));
});
test("fresh season has no fabricated standings, configured initial RP and unapproved criteria", async () => {
  const x = await board();
  assert.equal(x.season.id, "2090-10-01");
  assert.equal(x.season.policy_approved, false);
  assert.equal(x.season.reward_policy.minimum_matches, 10);
  assert.equal(x.your_position, null);
  assert.deepEqual(x.entries, []);
});
test("only completed matches add season RP; lifetime rating and XP remain separate", async () => {
  const id = await complete();
  const x = await board();
  assert.equal(x.your_position!.rp, 1012);
  assert.equal(x.your_position!.wins, 1);
  assert.equal(x.your_position!.matches, 1);
  const p = (
    await db.query<{ rating: number; total_xp: number }>(
      "select rating,total_xp from profiles where id=$1",
      [A],
    )
  ).rows[0]!;
  assert.equal(p.rating, 1015);
  assert.equal(p.total_xp, 100);
  assert.ok(
    await scalar(
      "select result->'ranked'->>'counted' as value from battle_matches where id=$1",
      [id],
    ),
  );
});
test("repeat finalization, restored result and duplicate answer cannot double-award seasonal RP", async () => {
  const id = await complete();
  const original = await board();
  await db.query("select private.finalize_battle($1)", [id]);
  assert.deepEqual((await board()).entries, original.entries);
  await assert.rejects(
    actor(A, "select battle_submit_answer($1,$2,$3,$4,$5) as value", [
      A,
      id,
      "battle-q5",
      "B",
      true,
    ]),
    /permission denied/,
  );
  assert.equal(
    await scalar("select count(*)::int as value from private.ranked_results"),
    1,
  );
});
test("same pair is limited to two valid completions per KST day; extra match keeps lifetime rewards", async () => {
  await complete();
  await complete();
  const id = await complete();
  assert.equal((await board()).your_position!.matches, 2);
  assert.equal(
    await scalar(
      "select result->'ranked'->>'reason' as value from battle_matches where id=$1",
      [id],
    ),
    "daily_pair_limit",
  );
  assert.equal(
    await scalar("select total_xp as value from profiles where id=$1", [A]),
    300,
  );
});
test("fresh queues and rematches cannot evade the five-match seasonal pair cap", async () => {
  for (let day = 10; day <= 12; day++) {
    await clock(`2090-10-${day}T12:00:00Z`);
    await complete();
    await complete();
  }
  assert.equal((await board()).your_position!.matches, 5);
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_results where reason='season_pair_limit'",
    ),
    1,
  );
});
test("draw is counted in matches and win-rate denominator, with zero change for equal RP", async () => {
  const id = await complete(A, B, true);
  assert.equal(
    await scalar(
      "select winner_user_id as value from battle_matches where id=$1",
      [id],
    ),
    null,
  );
  const x = await board();
  assert.equal(x.your_position!.rp, 1000);
  assert.equal(x.your_position!.draws, 1);
  assert.equal(x.your_position!.matches, 1);
  assert.equal((await board(B)).your_position!.rp, 1000);
});
test("equal RP ties use win rate, wins, first ranked time then stable identity", async () => {
  await complete(A, B, true);
  const x = await board();
  assert.deepEqual(
    x.entries.map((e) => e.user_id),
    [A, B],
  );
  assert.deepEqual(
    x.entries.map((e) => e.rank),
    [1, 2],
  );
});
test("month rollover freezes previous rankings and identity; new RP starts fresh without resetting XP/titles", async () => {
  await complete();
  const first = await board();
  await clock("2090-10-31T15:00:00Z");
  const next = await board();
  assert.equal(next.season.id, "2090-11-01");
  assert.deepEqual(next.entries, []);
  const old = await board(A, "2090-10-01");
  assert.ok(old.season.finalized_at);
  await db.query(
    "update profiles set nickname='Changed_later',equipped_title_id='first_blood' where id=$1",
    [A],
  );
  assert.equal(
    (await board(A, "2090-10-01")).entries[0]!.display_name,
    first.entries[0]!.display_name,
  );
  await complete();
  assert.equal((await board()).your_position!.rp, 1012);
  assert.equal(
    await scalar("select total_xp as value from profiles where id=$1", [A]),
    200,
  );
  assert.equal(
    await scalar(
      "select equipped_title_id as value from profiles where id=$1",
      [A],
    ),
    "first_blood",
  );
  assert.deepEqual((await board(A, "2090-10-01")).entries, old.entries);
});
test("no-traffic gaps create empty month archives, never imaginary rankings", async () => {
  await board();
  await clock("2091-01-01T00:00:00Z");
  const x = await board();
  assert.deepEqual(
    x.seasons.map((s) => s.id),
    ["2091-01-01", "2090-12-01", "2090-11-01", "2090-10-01"],
  );
  assert.equal((await board(A, "2090-12-01")).entries.length, 0);
});
test("unknown/future season cannot be created by an arbitrary browser argument", async () => {
  await board();
  await assert.rejects(board(A, "2099-01-01"), /Season not available/);
  assert.equal(
    await scalar("select count(*)::int as value from ranked_seasons"),
    1,
  );
});
test("non-school accounts, forged admin claims and students cannot review or access private audit/identity", async () => {
  await assert.rejects(board(OUT), /School session required/);
  await assert.rejects(
    actor(A, "select ranked_admin_board(null) as value"),
    /Teacher administrator required/,
  );
  await assert.rejects(
    actor(A, "select ranked_configure(1,1,1,true,'Forged approval') as value"),
    /Teacher administrator required/,
  );
  const x = JSON.stringify(await board());
  assert.ok(
    !x.includes("fixture0@") &&
      !x.includes("real_name") &&
      !x.includes("audit") &&
      !x.includes("reason"),
  );
});
test("direct season/RP/audit writes and anonymous RPC execution are revoked under broad hosted defaults", async () => {
  for (const role of ["anon", "authenticated", "service_role"])
    for (const table of [
      "public.ranked_seasons",
      "private.ranked_players",
      "private.ranked_results",
      "private.ranked_reviews",
      "private.ranked_audit",
    ])
      assert.equal(
        await scalar(
          "select has_table_privilege($1,$2,'INSERT,UPDATE,DELETE') as value",
          [role, table],
        ),
        false,
      );
  assert.equal(
    await scalar(
      "select has_function_privilege('anon','public.ranked_board(date)','execute') as value",
    ),
    false,
  );
  assert.equal(
    await scalar(
      "select has_function_privilege('authenticated','public.ranked_rollover()','execute') as value",
    ),
    false,
  );
});
test("all season tables have RLS and all new functions use an empty search path with no PUBLIC execute", async () => {
  const rows = (
    await db.query<{ name: string; rls: boolean }>(
      "select c.relname as name,c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and c.relname like 'ranked_%' and n.nspname in('public','private')",
    )
  ).rows;
  assert.equal(rows.length, 8);
  assert.ok(rows.every((r) => r.rls));
  const f = (
    await db.query<{ config: string[]; pub: boolean }>(
      "select p.proconfig as config, exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public') and (p.proname like '%ranked%' or p.proname='record_ranked_completion')",
    )
  ).rows;
  assert.ok(f.length > 15);
  assert.ok(f.every((r) => r.config.includes('search_path=""') && !r.pub));
});
test("criteria can change during the active season without changing RP; finalized thresholds remain frozen", async () => {
  await complete();
  const before = await board();
  await configure(1, 1);
  const active = await board();
  assert.equal(active.season.reward_policy.minimum_matches, 1);
  assert.deepEqual(
    active.entries.map((e) => e.rp),
    before.entries.map((e) => e.rp),
  );
  await clock("2090-11-01T01:00:00Z");
  await board();
  await configure(25, 2, true);
  assert.equal(
    (await board(A, "2090-10-01")).season.reward_policy.minimum_matches,
    1,
  );
  assert.equal((await board()).season.reward_policy.minimum_matches, 25);
});
test("provisional eligibility is not a teacher reward; unapproved criteria and active season block approval", async () => {
  await configure(1, 1);
  await complete();
  const x = await board();
  assert.equal(x.your_position!.provisional_eligible, true);
  assert.equal(x.your_position!.reward_status, "pending");
  await assert.rejects(
    actor(
      C,
      "select ranked_review('2090-10-01',$1,'approved','Teacher verified eligibility') as value",
      [A],
    ),
    /Finalized season/,
  );
  await clock("2090-11-01T00:00:00Z");
  await board();
  await assert.rejects(
    actor(
      C,
      "select ranked_review('2090-10-01',$1,'approved','Teacher verified eligibility') as value",
      [A],
    ),
    /Approved criteria/,
  );
});
test("finalized eligible rewards require separate criteria and individual decisions, all audited", async () => {
  await configure(1, 1);
  await complete();
  await clock("2090-11-01T00:00:00Z");
  await board();
  await actor(
    C,
    "select ranked_approve_policy('2090-10-01',true,'Criteria reviewed by teacher') as value",
  );
  await actor(
    C,
    "select ranked_review('2090-10-01',$1,'approved','Eligibility verified by teacher') as value",
    [A],
  );
  assert.equal(
    (await board(A, "2090-10-01")).your_position!.reward_status,
    "approved",
  );
  await actor(
    C,
    "select ranked_review('2090-10-01',$1,'rejected','Changed after evidence review') as value",
    [A],
  );
  assert.equal(
    (await board(A, "2090-10-01")).your_position!.reward_status,
    "rejected",
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_audit where action='reward_review'",
    ),
    2,
  );
});
test("teacher cannot approve someone outside eligibility thresholds", async () => {
  await configure(10, 2, true);
  await complete();
  await clock("2090-11-01T00:00:00Z");
  await board();
  await assert.rejects(
    actor(
      C,
      "select ranked_review('2090-10-01',$1,'approved','Teacher attempting override') as value",
      [A],
    ),
    /Approved criteria and eligibility/,
  );
});
test("confirmed violation blocks eligibility, holds future RP and revokes an approval without rewriting rank", async () => {
  await configure(1, 1, true);
  await complete();
  await clock("2090-11-01T00:00:00Z");
  const old = await board(A, "2090-10-01");
  await actor(
    C,
    "select ranked_review('2090-10-01',$1,'approved','Verified eligible student') as value",
    [A],
  );
  await actor(
    C,
    "select ranked_integrity_review('2090-10-01',$1,true,'Confirmed fixture farming violation') as value",
    [A],
  );
  const held = await board(A, "2090-10-01");
  assert.equal(held.your_position!.provisional_eligible, false);
  assert.equal(held.your_position!.reward_status, "rejected");
  assert.equal(held.your_position!.rp, old.your_position!.rp);
  await actor(
    C,
    "select ranked_integrity_review('2090-10-01',$1,false,'Finding cleared after staff review') as value",
    [A],
  );
  assert.equal(
    (await board(A, "2090-10-01")).your_position!.reward_status,
    "rejected",
  );
});
test("confirmed active integrity flag prevents either participant farming new RP", async () => {
  await configure();
  await complete();
  await actor(
    C,
    "select ranked_integrity_review('2090-10-01',$1,true,'Confirmed competitive integrity breach') as value",
    [A],
  );
  const id = await complete();
  assert.equal(
    await scalar(
      "select result->'ranked'->>'reason' as value from battle_matches where id=$1",
      [id],
    ),
    "integrity_hold",
  );
  assert.equal((await board()).your_position!.matches, 1);
});
test("duplicate verified school email identities cannot farm season RP", async () => {
  await db.query(
    "update profiles set email=(select email from profiles where id=$1) where id=$2",
    [A, C],
  );
  const id = await complete();
  assert.equal(
    await scalar(
      "select result->'ranked'->>'reason' as value from battle_matches where id=$1",
      [id],
    ),
    "duplicate_identity",
  );
  assert.deepEqual((await board()).entries, []);
});
test("incomplete and abandoned sessions never receive ranked credit and NEW BATTLE cannot overlap them", async () => {
  const id = await scalar("select battle_matchmake($1) as value", [A]);
  assert.equal(await scalar("select battle_matchmake($1) as value", [A]), id);
  assert.equal((await board()).entries.length, 0);
  await db.query("select battle_cancel_queue($1,$2)", [A, id]);
  assert.equal(
    await scalar("select count(*)::int as value from private.ranked_results"),
    0,
  );
  const next = await scalar("select battle_matchmake($1) as value", [A]);
  assert.notEqual(next, id);
  await scalar("select battle_matchmake($1) as value", [B]);
  assert.equal(await scalar("select battle_matchmake($1) as value", [A]), next);
});
test("teacher export is finalized-only, private, formula-safe and audited", async () => {
  await configure(1, 1, true);
  await complete();
  await assert.rejects(
    actor<ExportSeasonBoard>(C, "select ranked_export('2090-10-01') as value"),
    /Only finalized/,
  );
  await db.query("update profiles set real_name='=SUM(1,1)' where id=$1", [A]);
  await clock("2090-11-01T00:00:00Z");
  await board();
  await assert.rejects(
    actor(A, "select ranked_export('2090-10-01') as value"),
    /Teacher administrator/,
  );
  const x = await actor<ExportSeasonBoard>(
    C,
    "select ranked_export('2090-10-01') as value",
  );
  assert.equal(
    x.verification.find((v) => v.user_id === A)!.real_name,
    "=SUM(1,1)",
  );
  assert.ok(seasonCsv(x).includes("'=SUM(1,1)"));
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.ranked_audit where action='csv_export'",
    ),
    1,
  );
});
test("CSV escaping blocks whitespace-prefixed formulas, quotes and CRLF attacks", () => {
  for (const s of ["=2+2", " @cmd", "\t=1", "\r+cmd", "-cmd"])
    assert.ok(csvCell(s).startsWith("\"'"));
  assert.equal(csvCell('A,"B"'), '"A,""B"""');
});
test("new migration cannot rewrite old history or directly modify lifetime progression", async () => {
  const sql = await readFile(
    new URL(
      "../supabase/migrations/20261014100528_monthly_ranked_seasons.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(!/\b(drop|truncate|delete from)\b/i.test(sql));
  assert.ok(!/update\s+public\.profiles/i.test(sql));
});

test("default 10-match and two-opponent thresholds require ten counted games, not raw completions", async () => {
  for (let day = 10; day <= 12; day++) {
    await clock(`2090-10-${day}T12:00:00Z`);
    for (let n = 0; n < 2; n++) {
      await complete(A, B);
      await complete(A, C);
    }
  }
  const x = await board();
  assert.equal(x.your_position!.matches, 10);
  assert.equal(x.your_position!.distinct_opponents, 2);
  assert.equal(x.your_position!.provisional_eligible, true);
  assert.equal(x.your_position!.reward_status, "pending");
  assert.equal(x.season.policy_approved, false);
});
test("stale waiting queue is cancelled without erasing records and a new valid queue is created", async () => {
  const id = await scalar<string>("select battle_matchmake($1) as value", [A]);
  await db.query(
    "update battle_matches set created_at=clock_timestamp()-interval '16 minutes' where id=$1",
    [id],
  );
  const next = await scalar<string>("select battle_matchmake($1) as value", [
    A,
  ]);
  assert.notEqual(next, id);
  assert.equal(
    await scalar("select status as value from battle_matches where id=$1", [
      id,
    ]),
    "cancelled",
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from battle_match_players where match_id=$1",
      [id],
    ),
    1,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from battle_match_players where user_id=$1 and is_current",
      [A],
    ),
    1,
  );
});
test("maximum-length integrity reason can safely revoke an approval", async () => {
  await configure(1, 1, true);
  await complete();
  await clock("2090-11-01T00:00:00Z");
  await board();
  await actor(
    C,
    "select ranked_review('2090-10-01',$1,'approved','Confirmed eligible student') as value",
    [A],
  );
  await actor(
    C,
    "select ranked_integrity_review('2090-10-01',$1,true,$2) as value",
    [A, "x".repeat(500)],
  );
  assert.equal(
    (await board(A, "2090-10-01")).your_position!.reward_status,
    "rejected",
  );
});

test("staff cannot approve their own reward or clear their own integrity finding", async () => {
  await teacher();
  await complete(C, A);
  await clock("2090-11-01T00:00:00Z");
  await board();
  await assert.rejects(
    actor(
      C,
      "select ranked_review('2090-10-01',$1,'approved','Self approval attempt') as value",
      [C],
    ),
    /Staff cannot review/,
  );
  await assert.rejects(
    actor(
      C,
      "select ranked_integrity_review('2090-10-01',$1,false,'Self clearance attempt') as value",
      [C],
    ),
    /Staff cannot review/,
  );
});

test("a populated pre-season schema upgrades without replaying completed results or resetting any profile", async () => {
  const old = new PGlite();
  try {
    await setupBattleDb(old, true, false);
    const value = async (sql: string, args: unknown[] = []) =>
      (await old.query<{ value: unknown }>(sql, args)).rows[0]!.value;
    const id = await value("select battle_matchmake($1) as value", [A]);
    await value("select battle_matchmake($1) as value", [B]);
    await old.query(
      "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
      [id],
    );
    for (const user of [A, B])
      for (let q = 1; q <= 5; q++)
        await old.query("select battle_submit_answer($1,$2,$3,'B',$4)", [
          user,
          id,
          `battle-q${q}`,
          user === A,
        ]);
    const previous = await value(
      "select to_jsonb(m) as value from battle_matches m where id=$1",
      [id],
    );
    const profiles = (await old.query("select * from profiles order by id"))
      .rows;
    await old.exec(
      await readFile(
        new URL(
          "../supabase/migrations/20261014100528_monthly_ranked_seasons.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.deepEqual(
      await value(
        "select to_jsonb(m) as value from battle_matches m where id=$1",
        [id],
      ),
      previous,
    );
    assert.deepEqual(
      (await old.query("select * from profiles order by id")).rows,
      profiles,
    );
    await old.query("select set_config('request.jwt.claims',$1,false)", [
      JSON.stringify({
        sub: A,
        session_id: sessionId(A),
        amr: [{ method: "oauth" }],
      }),
    ]);
    const board = (await value(
      "select ranked_board(null) as value",
    )) as SeasonBoard;
    assert.deepEqual(board.entries, []);
    assert.equal(
      await value("select count(*)::int as value from private.ranked_results"),
      0,
    );
  } finally {
    await old.close();
  }
});
