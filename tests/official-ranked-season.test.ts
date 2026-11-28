import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { A, B, C, OUT, sessionId, setupBattleDb } from "./helpers/battle-db";
import { isSeasonId, parseSeasonKst, seasonCsvFilename, seasonKstInput, validateSeasonDates } from "../src/features/seasons/rules";
import type { reviewSeason } from "../src/features/seasons/actions";
import { seasonCsv } from "../src/features/seasons/csv";
import type { AdminSeasonBoard, ExportSeasonBoard, RankedResult, SeasonBoard } from "../src/features/seasons/types";
import type { TimeSnapshot } from "../src/features/time-attack/types";

const db = new PGlite();
const admin = C;
const start = "2026-11-26T22:00:00+09:00";
const end = "2026-12-14T00:00:00+09:00";
const seasonId = "2026-11-26";
const reason = "Verified official season fixture";
const settings = { mode: "items", duration_seconds: 210, unit_scope: "all" };
const closed = { code: "P0203" };

async function value<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
}
const clock = (stamp: string) => value("select set_config('fixture.season_now',$1,false) as value", [stamp]);

async function asRole<T>(role: "authenticated" | "anon" | "service_role", run: () => Promise<T>, user?: string) {
  await db.exec("savepoint official_call");
  try {
    if (user) await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: user, session_id: sessionId(user), amr: [{ method: "oauth" }] }),
    ]);
    await db.exec(`set local role ${role}`);
    const result = await run();
    await db.exec("reset role; release official_call");
    return result;
  } catch (error) {
    await db.exec("rollback to official_call; release official_call");
    throw error;
  }
}
const asUser = <T>(user: string, run: () => Promise<T>) => asRole("authenticated", run, user);
const call = (user: string, action: string, payload: object = {}) =>
  asRole("service_role", () => value<TimeSnapshot>("select public.arena_time_request($1,$2,$3) as value",
    [user, action, JSON.stringify(payload)]));
const schedule = (user = admin, from = start, until = end, id: string | null = null) =>
  asUser(user, () => value<string>("select public.ranked_schedule_official($1,$2,$3,$4)::text as value",
    [id, from, until, reason]));
const board = (user: string, id: string | null = null) =>
  asUser(user, () => value<SeasonBoard>("select public.ranked_board($1) as value", [id]));
const adminBoard = (user: string, id: string | null = null) =>
  asUser(user, () => value<AdminSeasonBoard>("select public.ranked_admin_board($1) as value", [id]));
const closeSeasons = () => db.exec("select private.close_ranked_seasons()");
const result = (match: string) =>
  value<RankedResult>("select payload as value from private.ranked_results where match_id=$1", [match]);

async function pair() {
  const match = (await call(A, "matchmake", settings)).match!;
  assert.equal((await call(B, "matchmake", settings)).match!.id, match.id);
  await call(A, "ready", { match_id: match.id });
  return match.id;
}

async function startGame() {
  const id = await pair();
  const countdown = (await call(B, "ready", { match_id: id })).match!;
  await clock(countdown.started_at!);
  return (await call(A, "restore", { match_id: id })).match!;
}

async function answer(user: string, match: string) {
  const { question } = await call(user, "restore", { match_id: match });
  const choice = await value<string>(
    `select i.choice_ids->>q.correct_answer as value from private.arena_time_instances i
    join private.arena_time_questions q on q.id=i.question_id where i.id=$1`, [question!.instance_id],
  );
  await call(user, "answer", { match_id: match, instance_id: question!.instance_id, choice_id: choice });
}

before(async () => {
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true, true, true);
  await db.exec(`
    create role supabase_auth_admin;
    alter table auth.identities add column provider_id text;
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path=''
    as $$select current_setting('fixture.season_now')::timestamptz$$;
    create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path=''
    as $$select private.ranked_clock()$$;
  `);
  await clock("2026-11-26T21:00:00+09:00");
  await db.exec("select private.activate_unified_ranked_test('2026-11-01','RESET CURRENT TEST SEASON TO ZERO')");
  await db.query("update profiles set role='admin' where id=$1", [admin]);
  for (const file of [
    "20261124142105_ranked_competitive_integrity.sql",
    "20261124144623_ranked_season_attribution.sql",
    "20261124150111_ranked_achievement_collection.sql",
    "20261124160719_lifetime_levels_season_rewards.sql",
    "20261124221113_final_release_availability.sql",
    "20261124225514_ranked_tier_achievement_thresholds.sql",
    "20261126125230_official_ranked_season.sql",
    "20261126131353_verified_school_google_access.sql",
    "20261126150025_admin_standings_verified_school_email.sql",
    "20261128112720_restrict_student_profile_real_names.sql",
  ]) await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"));
  assert.equal(await value("select count(*)::int as value from private.official_ranked_seasons"), 0);
  assert.equal(await value("select ranking_rules->>'daily_pair_cap' as value from ranked_seasons where id='2026-11-01'"), "20");
});
after(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

test("KST form preserves the intended cutoff and validates custom season IDs", () => {
  assert.equal(parseSeasonKst("2026-12-14T00:00"), "2026-12-13T15:00:00.000Z");
  assert.equal(seasonKstInput("2026-12-13T15:00:00Z"), "2026-12-14T00:00:00");
  assert.equal(parseSeasonKst("2026-11-26T24:00"), null);
  assert.equal(parseSeasonKst("2026-11-26T22:00:00+09:00"), null);
  assert.equal(parseSeasonKst("2026-02-30T00:00"), null);
  assert.equal(isSeasonId(seasonId), true);
  assert.equal(seasonCsvFilename(seasonId), "calculus-arena-2026-11-26.csv");
  assert.equal(seasonCsvFilename("2026-11-01"), "calculus-arena-2026-11.csv");
});

test("the scheduling server action rejects an elapsed KST start and saves genuinely future form values", async () => {
  const now = Date.parse("2026-11-26T21:00:00+09:00");
  const exports = {} as { reviewSeason: typeof reviewSeason };
  const modules = {
    "next/cache": { revalidatePath() {} },
    "@/features/auth/session": { getSessionContext: async () => ({
      status: "ready",
      profile: { role: "admin", onboarding_completed: true },
      supabase: { rpc: async (name: string, args: Record<string, string | null>) => {
        assert.equal(name, "ranked_schedule_official");
        assert.equal(args.p_start, "2026-11-26T13:00:00.000Z");
        assert.equal(args.p_end, "2026-12-13T15:00:00.000Z");
        return { error: null, data: await asUser(admin, () => value(
          "select ranked_schedule_official($1,$2,$3,$4)::text as value",
          [args.p_season, args.p_start, args.p_end, args.p_reason],
        )) };
      } },
    }) },
    "./rules": { isSeasonId, validateSeasonDates },
    "@/features/battle/request": {},
  };
  const source = await readFile(new URL("../src/features/seasons/actions.ts", import.meta.url), "utf8");
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    require: (id: keyof typeof modules) => modules[id],
    Date: class extends Date { static now() { return now; } },
  });
  const form = new FormData();
  form.set("kind", "schedule");
  form.set("reason", reason);
  form.set("starts_at", "2026-11-26T21:00");
  form.set("ends_at", "2026-12-14T00:00");
  const initial = { error: null, success: false };
  const rejected = await exports.reviewSeason(initial, form);
  assert.match(rejected.error!, /2026-11-26 21:00:00 KST has already passed/);
  assert.equal(await value("select count(*)::int as value from private.official_ranked_seasons"), 0);
  form.set("starts_at", "2026-11-26T22:00:00");
  const saved = await exports.reviewSeason(initial, form);
  assert.equal(saved.success, true);
  assert.equal(await value(`select starts_at='2026-11-26 13:00:00+00' and ends_at='2026-12-13 15:00:00+00' as value
    from ranked_seasons where id=$1`, [seasonId]), true);
  assert.match((validateSeasonDates("2026-11-26T22:00", "2026-11-26T22:00", now) as {error:string}).error, /must be later/);
});

test("only administrators can schedule and edit future windows and custom rules stay fixed", async () => {
  await assert.rejects(schedule(A), /administrator required/);
  await assert.rejects(schedule(admin, end, start), /future start and a later end/);
  await assert.rejects(schedule(admin, "2026-11-26T20:00:00+09:00"), /future start/);
  assert.equal(await schedule(), seasonId);
  assert.equal((await board(A)).season.phase, "scheduled");
  await assert.rejects(schedule(), /overlaps another official season/);
  assert.equal(await schedule(admin, start, "2026-12-14T00:05:00+09:00", seasonId), seasonId);
  assert.equal(await schedule(admin, start, end, seasonId), seasonId);
  await asUser(admin, () => db.query("select ranked_configure(8,3,1,true,$1)", [reason]));
  const current = await adminBoard(admin);
  assert.deepEqual(current.season.reward_policy, { top_places: 3, minimum_matches: 10, minimum_opponents: 2, version: 1 });
  assert.equal(current.official_rewards?.is_official, true);

  await assert.rejects(call(A, "matchmake", settings), closed);
  await clock(start);
  assert.equal((await board(A)).season.phase, "live");
  await assert.rejects(schedule(admin, "2026-11-27T00:00:00+09:00", end, seasonId), /upcoming custom season/);
  assert.equal((await call(A, "matchmake", settings)).match?.status, "waiting");
});

test("students cannot see peers’ real names and the regular board stays nickname-only", async () => {
  await schedule();
  await clock(start);
  await db.query(`insert into private.ranked_players(season_id,user_id,rp,matches,wins,first_ranked_at)
    values($1,$2,1200,10,10,private.ranked_clock())`, [seasonId, A]);
  await db.query("update profiles set real_name='Private Fixture Name', email='profile-only@school.example' where id=$1", [A]);
  await db.query(`insert into private.ranked_players(season_id,user_id,rp,matches,wins,first_ranked_at)
    values($1,$2,1000,2,2,private.ranked_clock()),($1,$3,1000,2,2,private.ranked_clock()),
          ($1,$4,1000,2,2,private.ranked_clock())`, [seasonId, B, OUT, admin]);

  assert.deepEqual((await adminBoard(admin)).verified_school_emails, {
    [A]: "fixture0@school.example", [B]: "fixture1@school.example",
  });
  await db.query(`update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','false')
    where user_id=$1`, [B]);
  assert.deepEqual((await adminBoard(admin)).verified_school_emails, { [A]: "fixture0@school.example" });
  await db.query(`update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','true')
    where user_id=$1`, [B]);

  assert.equal((await adminBoard(admin)).identities?.[A], "Private Fixture Name");
  assert.equal((await board(B)).entries[0]?.display_name, "Fixture_0");
  assert.doesNotMatch(JSON.stringify(await board(B)), /Private Fixture Name|identities|verified_school_emails|fixture0@|profile-only@/);
  const profilePage = await asUser(B, () => value("select to_jsonb(p) as value from get_school_profile_page($1) p", [A]));
  assert.deepEqual(profilePage, {
    id: A, real_name: null, nickname: "Fixture_0", profile_image_path: null, rating: 1000,
  });
  const ownerName = await asUser(A, () => value("select real_name as value from get_school_profile_page($1)", [A]));
  assert.equal(ownerName, "Private Fixture Name");
  await assert.rejects(adminBoard(B), /administrator required/);
  await assert.rejects(asRole("anon", () => db.query("select ranked_admin_board($1)", [seasonId])), /permission denied/);
  await assert.rejects(
    asUser(B, () => db.query("select complete_onboarding('Changed Name','ChangedNick')")), /Onboarding unavailable/,
  );
  await assert.rejects(
    asUser(B, () => db.query("update profiles set real_name='Changed Name' where id=$1", [B])), /permission denied/,
  );
  assert.equal(await asUser(B, () => value("select real_name as value from get_school_profile($1)", [A])), null);
  assert.equal(await asUser(B, () => value("select count(*)::int as value from profiles where id=$1", [A])), 0);
  await assert.rejects(
    asUser(B, () => db.query("select real_name from private.ranked_snapshots")), /permission denied/,
  );
  await assert.rejects(
    asUser(admin, () => db.query("select ranked_export($1)", [seasonId])), /Only finalized/,
  );

  await clock(end);
  await closeSeasons();
  await closeSeasons();
  assert.equal(await value("select count(*)::int as value from private.ranked_snapshots where season_id=$1", [seasonId]), 1);
  const finalAdminBoard = await adminBoard(admin, seasonId);
  assert.equal(finalAdminBoard.identities?.[A], "Private Fixture Name");
  assert.deepEqual(finalAdminBoard.verified_school_emails, { [A]: "fixture0@school.example" });
  const exported = await asUser(admin, () => value<ExportSeasonBoard>("select ranked_export($1) as value", [seasonId]));
  assert.match(seasonCsv(exported), /"Fixture_0".*"Private Fixture Name"/);
  assert.doesNotMatch(JSON.stringify(exported), /"email"|fixture0@|profile-only@/);
  assert.doesNotMatch(seasonCsv(exported), /School email|fixture0@/);
  await assert.rejects(asUser(B, () => db.query("select ranked_export($1)", [seasonId])), /administrator required/);
});

test("cutoff blocks a last-second countdown, fresh queue and rematch acceptance", async () => {
  await schedule();
  await clock("2026-12-13T23:59:10+09:00");
  const source = await startGame();
  await call(A, "leave", { match_id: source.id });
  await call(A, "rematch", { match_id: source.id, decision: "request" });
  const pending = await pair();
  await clock("2026-12-13T23:59:59+09:00");
  await assert.rejects(call(B, "ready", { match_id: pending }), closed);
  await call(A, "leave", { match_id: pending });
  await clock(end);
  await assert.rejects(call(A, "matchmake", settings), closed);
  await assert.rejects(call(B, "rematch", { match_id: source.id, decision: "accept" }), closed);
  await clock("2026-12-15T12:00:00+09:00");
  await assert.rejects(call(A, "matchmake", settings), closed);
});

test("a started match continues after cutoff and the scheduled worker settles and freezes it", async () => {
  await schedule();
  await clock("2026-12-13T23:59:50+09:00");
  const game = await startGame();
  await clock(end);
  await closeSeasons();
  assert.equal(await value("select finalized_at as value from ranked_seasons where id=$1", [seasonId]), null);
  assert.equal((await call(A, "restore", { match_id: game.id })).match?.status, "active");
  await answer(A, game.id);

  await clock(game.ends_at!);
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1", [game.id]);
  await closeSeasons();
  assert.equal((await result(game.id)).season_id, seasonId);
  assert.equal((await result(game.id)).counted, true);
  assert.equal((await board(A)).season.phase, "finalized");
  assert.equal(await value("select result->>'reason' as value from arena_time_matches where id=$1", [game.id]), "time_limit");
  await closeSeasons();
  assert.equal(await value("select count(*)::int as value from private.ranked_audit where season_id=$1 and action='finalized'", [seasonId]), 1);
});

test("an official window gets fresh standings and later schedules do not reopen finalized results", async () => {
  const legacyGame = await startGame();
  await call(A, "leave", { match_id: legacyGame.id });
  assert.equal((await result(legacyGame.id)).season_id, "2026-11-01");

  await schedule();
  await clock(start);
  assert.equal((await board(A)).your_placement_matches, 0);
  assert.equal((await board(A, "2026-11-01")).your_placement_matches, 1);
  await clock("2026-12-13T23:59:54+09:00");
  const lastGame = await startGame();

  const nextStart = "2026-12-14T00:00:00+09:00";
  const nextId = await schedule(admin, nextStart, "2027-01-02T00:00:00+09:00");
  await clock(nextStart);
  assert.equal((await board(A)).season.id, nextId);
  await call(B, "leave", { match_id: lastGame.id });
  assert.equal((await result(lastGame.id)).season_id, seasonId);
  assert.equal((await board(A, seasonId)).season.phase, "finalized");
  assert.equal((await board(A, nextId)).your_placement_matches, 0);
  const nextGame = await startGame();
  await call(A, "leave", { match_id: nextGame.id });
  assert.equal((await result(nextGame.id)).season_id, nextId);
  assert.equal((await board(A, seasonId)).your_placement_matches, 1);
});

test("exactly 20 games per pair count and the next KST date restores the allowance", async () => {
  await schedule();
  await clock(start);
  for (let n = 1; n <= 21; n++) {
    const game = await startGame();
    await call(n % 2 === 0 ? B : A, "leave", { match_id: game.id });
    const ranked = await result(game.id);
    assert.equal(ranked.counted, n <= 20);
    if (n === 21) assert.equal(ranked.reason, "daily_pair_limit");
  }
  assert.equal((await board(A)).entries.find(entry => entry.user_id === A)?.matches, 20);
  await clock("2026-11-27T00:00:00+09:00");
  const game = await startGame();
  await call(A, "leave", { match_id: game.id });
  assert.equal((await result(game.id)).counted, true);
});

test("an administrator and a student can play the same ranked Item Battle and settle Elo", async () => {
  await schedule();
  await clock(start);
  const matchId = (await call(admin, "matchmake", settings)).match!.id;
  assert.equal((await call(A, "matchmake", settings)).match!.id, matchId);
  await call(admin, "ready", { match_id: matchId });
  const countdown = (await call(A, "ready", { match_id: matchId })).match!;
  await clock(countdown.started_at!);
  assert.equal((await call(admin, "restore", { match_id: matchId })).match?.status, "active");
  await clock(new Date(Date.parse(countdown.started_at!) + 3_000).toISOString());
  await answer(admin, matchId);
  await call(A, "leave", { match_id: matchId });
  const ranked = await result(matchId);
  assert.equal(ranked.counted, true);
  assert.equal(ranked.season_id, seasonId);
  assert.deepEqual(
    await value(`select jsonb_object_agg(user_id, rp) as value
      from private.ranked_players where season_id=$1`, [seasonId]),
    { [admin]: 1012, [A]: 988 },
  );
});

test("teacher review selects the first three qualifying students after rank, participation and integrity checks", async () => {
  await schedule();
  await clock(start);
  const extra = await db.query<{ id: string }>(`insert into auth.users(id,email)
    select gen_random_uuid(),'extra-'||n||'@school.example' from generate_series(1,4)n returning id`);
  const [flagged, next, third, fourth] = extra.rows.map(row => row.id);
  for (const { id } of extra.rows) {
    await db.query(`insert into profiles(id,email,real_name,nickname,onboarding_completed)
      select id,email,'Extra Fixture','Extra_'||left(id::text,6),true from auth.users where id=$1`, [id]);
  }
  const order = [A, admin, B, OUT, flagged, next, third, fourth];
  for (const [index, user] of order.entries()) {
    await db.query(`insert into private.ranked_players(season_id,user_id,rp,matches,wins,first_ranked_at)
      values($1,$2,$3,$4,$4,private.ranked_clock())`, [seasonId, user, 1500 - index * 10, user === A ? 9 : 10]);
    if (user === A || user === admin) continue;
    for (const opponent of user === B ? [admin] : [A, admin]) {
      const match = await value<string>(`insert into arena_time_matches(mode,duration_seconds,status,finalized_at)
        values('items',210,'completed',private.ranked_clock()) returning id as value`);
      await db.query(`insert into private.ranked_results(match_id,season_id,player_a,player_b,completed_at,kst_day,counted,reason,payload,mode)
        values($1,$2,least($3::uuid,$4::uuid),greatest($3::uuid,$4::uuid),private.ranked_clock(),'2026-11-26',true,'ranked','{}','items')`,
        [match, seasonId, user, opponent]);
    }
  }
  await asUser(admin, () => db.query("select ranked_integrity_review($1,$2,true,$3)", [seasonId, flagged, reason]));
  const chosen = (standings: SeasonBoard) => standings.entries.filter(entry => entry.provisional_eligible).map(entry => entry.user_id);
  assert.deepEqual(chosen(await board(A)), [OUT, next, third]);
  await clock(end);
  await closeSeasons();
  assert.deepEqual(chosen(await board(A)), [OUT, next, third]);
  await asUser(admin, () => db.query("select ranked_approve_policy($1,true,$2)", [seasonId, reason]));
  await asUser(admin, () => db.query("select ranked_review($1,$2,'approved',$3)", [seasonId, third, reason]));
  await assert.rejects(
    asUser(admin, () => db.query("select ranked_review($1,$2,'approved',$3)", [seasonId, fourth, reason])),
    /Approved criteria and eligibility required/,
  );
  assert.equal((await board(A)).entries.find(entry => entry.user_id === third)?.reward_status, "approved");
  await asUser(admin, () => db.query("select ranked_integrity_review($1,$2,false,$3)", [seasonId, flagged, reason]));
  const reviewed = await board(A);
  assert.deepEqual(chosen(reviewed), [OUT, flagged, next]);
  assert.equal(reviewed.entries.find(entry => entry.user_id === third)?.reward_status, "rejected");
});
