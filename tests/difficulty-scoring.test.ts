import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B } from "./helpers/battle-db";
import type { TimeMode, TimeSnapshot } from "../src/features/time-attack/types";
import { validateTimeCommand } from "../src/features/time-attack/request";

const db = new PGlite();
const migration = new URL("../supabase/migrations/20261031122343_difficulty_scoring_v2.sql", import.meta.url);
let oldActive: string;
let oldCompleted: string;
let migrationPreservedHistory: boolean;
let protectedFunctionsUnchanged: boolean;
let verificationRows: Record<string, unknown>[];
const scalar = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<{ value: T; }>(sql, params)).rows[0]!.value;
const clock = (stamp: string) => scalar("select set_config('fixture.scoring_now',$1,true) as value", [stamp]);
const advance = (seconds: number) => scalar("select set_config('fixture.scoring_now',(private.arena_time_now()+$1*interval '1 second')::text,true) as value", [seconds]);
async function call(user: string, action: string, payload: object = {}) {
  await db.exec("savepoint service_call");
  try {
    await db.exec("set local role service_role");
    const value = await scalar<TimeSnapshot>("select public.arena_time_request($1,$2,$3::jsonb) as value", [user, action, JSON.stringify(payload)]);
    await db.exec("reset role; release service_call");
    return value;
  } catch (e) {
    await db.exec("rollback to service_call; reset role; release service_call");
    throw e;
  }
}
async function rejected(fn: () => Promise<unknown>, pattern: RegExp) {
  await db.exec("savepoint rejected");
  try { await assert.rejects(fn(), pattern); }
  finally { await db.exec("rollback to rejected; release rejected"); }
}
async function start(mode: TimeMode) {
  let s = await call(A, "matchmake", { mode, duration_seconds: 180 });
  const peer = await call(B, "matchmake", { mode, duration_seconds: 180 });
  assert.equal(peer.match!.id, s.match!.id);
  await call(A, "ready", { match_id: s.match!.id });
  await call(B, "ready", { match_id: s.match!.id });
  await advance(3);
  s = await call(A, "restore");
  return s;
}
async function answer(user: string, correct = true) {
  let s = await call(user, "restore");
  if (s.own?.answer_available_at && Date.parse(s.own.answer_available_at) > Date.parse(s.server_now)) {
    await clock(s.own.answer_available_at);
    s = await call(user, "restore");
  }
  const row = await scalar<{ tokens: Record<string, string>; key: string; }>(
    "select jsonb_build_object('tokens',i.choice_ids,'key',q.correct_answer) as value from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id where i.id=$1",
    [s.question!.instance_id],
  );
  const key = correct ? row.key : Object.keys(row.tokens).find((k) => k !== row.key)!;
  await advance(1);
  return call(user, "answer", { match_id: s.match!.id, instance_id: s.question!.instance_id, choice_id: row.tokens[key] });
}
async function finish(s: TimeSnapshot) {
  await clock(s.match!.ends_at!);
  await db.query("update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1", [s.match!.id]);
  return call(A, "restore", { match_id: s.match!.id });
}
const history = () => scalar(`select jsonb_build_object(
 'profiles',(select jsonb_agg(to_jsonb(t) order by id) from profiles t),
 'seasons',(select jsonb_agg(to_jsonb(t) order by id) from ranked_seasons t),
 'ranked',(select jsonb_agg(to_jsonb(t) order by season_id,user_id) from private.ranked_players t),
 'ranked_results',(select jsonb_agg(to_jsonb(t) order by match_id) from private.ranked_results t),
 'matches',(select jsonb_agg(to_jsonb(t) order by id) from arena_time_matches t),
 'players',(select jsonb_agg(to_jsonb(t) order by match_id,user_id) from arena_time_players t),
 'decks',(select jsonb_agg(to_jsonb(t) order by match_id) from private.arena_time_decks t),
 'state',(select jsonb_agg(to_jsonb(t) order by match_id,user_id) from private.arena_time_state t),
 'instances',(select jsonb_agg(to_jsonb(t)-'awarded_points' order by id) from private.arena_time_instances t),
 'questions',(select jsonb_agg(to_jsonb(t) order by id) from private.arena_time_questions t),
 'items',(select jsonb_agg(to_jsonb(t) order by id) from private.arena_time_items t),
 'events',(select jsonb_agg(to_jsonb(t) order by id) from private.arena_time_events t),
 'classic_matches',(select jsonb_agg(to_jsonb(t) order by id) from battle_matches t),
 'classic_answers',(select jsonb_agg(to_jsonb(t) order by match_id,user_id,question_id) from private.battle_answers t)
 ) as value`);
const protectedFunctions = () => scalar(`select jsonb_object_agg(oid::regprocedure::text,md5(pg_get_functiondef(oid))) as value from pg_proc where oid in(
 'private.record_arena_ranked(uuid,text,uuid)'::regprocedure,'private.ranked_elo_delta(integer,integer,numeric,integer)'::regprocedure,
 'private.arena_time_finish(uuid,text,uuid)'::regprocedure,'private.arena_time_use(uuid,uuid,uuid)'::regprocedure,
 'private.arena_time_question(uuid,uuid)'::regprocedure,'private.arena_time_submission_guard()'::regprocedure,
 'private.arena_time_answer_available_at(uuid,uuid)'::regprocedure,'private.arena_time_award(uuid,uuid)'::regprocedure)`);

before(async () => {
  // Entire database is disposable PGlite, never a linked or copied production DB.
  await setupBattleDb(db, true, true, undefined, true);
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select current_setting('fixture.scoring_now')::timestamptz$$;
    create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$;`);
  await db.exec("begin");
  await clock("2095-01-10T00:00:00Z");
  await scalar("select private.activate_unified_ranked_test('2095-01-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  let s = await start("normal");
  for (let n = 0;n < 5;n++) { s = await answer(A); await answer(B, false); }
  s = await finish(s); oldCompleted = s.match!.id;
  s = await start("items"); oldActive = s.match!.id;
  await answer(A);
  await db.exec("commit");
  const prior = JSON.stringify(await history()); const functions = JSON.stringify(await protectedFunctions());
  await db.exec(await readFile(migration, "utf8"));
  migrationPreservedHistory = prior === JSON.stringify(await history());
  protectedFunctionsUnchanged = functions === JSON.stringify(await protectedFunctions());
  // Simulate CLI history solely in this synthetic local database.
  await db.exec("create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key); insert into supabase_migrations.schema_migrations values('20261031122343')");
  verificationRows = (await db.exec(await readFile(new URL("../supabase/operations/verify-difficulty-scoring-v2.sql", import.meta.url), "utf8"))).flatMap(result => result.rows);
});
after(() => db.close());
beforeEach(async () => { await db.exec("begin"); await clock("2095-01-10T00:04:00Z"); });
afterEach(() => db.exec("rollback"));

async function fresh(mode: TimeMode) {
  await call(A, "leave", { match_id: oldActive });
  // Synthetic questions only. Mutations roll back after each isolated test.
  await db.exec("update private.arena_time_questions set publication_status='archived'");
  for (let level = 1;level <= 5;level++) await db.query(`insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,validation_status,publication_status)
   values($1,4,'Scoring fixture','Fixture',$2,30,$3,'{"A":"a","B":"b","C":"c","D":"d"}','A','Synthetic explanation','validated','published')`, [`SCORE-${level}`, level, `Synthetic level ${level}`]);
  return start(mode);
}

test("migration preserves completed/active legacy data, question bank, RP, seasons and all protected gameplay functions", async () => {
  assert.ok(migrationPreservedHistory); assert.ok(protectedFunctionsUnchanged);
  assert.equal(await scalar("select score as value from arena_time_players where match_id=$1 and user_id=$2", [oldCompleted, A]), 500);
  assert.equal(await scalar("select result->'players'->0->>'score' as value from arena_time_matches where id=$1", [oldCompleted]), "500");
  assert.equal(await scalar("select count(*)::integer as value from private.arena_time_instances where awarded_points is not null"), 0);
});

test("existing in-flight matches stay fixed-100 and historical feedback remains accurate", async () => {
  await clock("2095-01-10T00:03:30Z");
  const before = await call(A, "restore", { match_id: oldActive });
  assert.equal(before.scoring_version, 1); assert.equal(before.feedback!.awarded_points, 100);
  assert.equal(before.question!.base_points, 100);
  let s = before;
  for (let n = 0;n < 5;n++) { s = await answer(A); assert.equal(s.feedback!.awarded_points, 100); }
  assert.equal(s.players.find(p => p.user_id === A)!.score, 600);
  const done = await call(A, "restore", { match_id: oldCompleted });
  assert.equal(done.scoring_version, 1); assert.equal(done.match!.result!.players.find(p => p.user_id === A)!.score, 500);
  await rejected(() => db.query("update arena_time_players set score=score+50 where match_id=$1 and user_id=$2", [oldActive, A]), /Legacy score mismatch/);
});

for (const mode of ["normal", "items"] as const) {
  test(`${mode}: common frozen V2 values, exact totals, zero wrong points, unchanged charges, counted completion and rematch`, async () => {
    let s = await fresh(mode); const id = s.match!.id;
    const rules = await scalar<{ scoring_version: number; question_points: Record<string, number> ;}>("select rules as value from private.arena_time_decks where match_id=$1", [id]);
    assert.equal(rules.scoring_version, 2); assert.deepEqual(rules.question_points, { "SCORE-1": 100, "SCORE-2": 150, "SCORE-3": 200, "SCORE-4": 250, "SCORE-5": 300 });
    const peer = await call(B, "restore"); assert.equal(peer.question!.id, s.question!.id); assert.equal(peer.question!.base_points, s.question!.base_points);
    assert.notEqual(peer.question!.choices[0]!.id, s.question!.choices[0]!.id);
    assert.ok(!JSON.stringify(s).includes('correct_answer')); assert.equal(s.feedback, null);
    let total = 0;
    for (const points of [100, 150, 200, 250, 300]) {
      assert.equal(s.question!.base_points, points);
      const peerQuestion = (await call(B, "restore")).question!;
      assert.equal(peerQuestion.id, s.question!.id);
      assert.equal(peerQuestion.base_points, points);
      s = await answer(A); total += points;
      assert.equal(s.feedback!.awarded_points, points); assert.equal(s.players.find(p => p.user_id === A)!.score, total);
      const wrong = await answer(B, false); assert.equal(wrong.feedback!.awarded_points, 0); assert.equal(wrong.players.find(p => p.user_id === B)!.score, 0);
      if (points === 100) assert.equal(s.own!.charge, mode === 'items' ? 40 : 0);
    }
    const ended = await finish(s); const result = ended.match!.result!;
    assert.equal(result.winner, A); assert.equal(result.players.find(p => p.user_id === A)!.score, 1000);
    assert.equal(result.ranked && result.ranked.counted, true);
    if (result.ranked) {
      const a = result.ranked.players[A]!, b = result.ranked.players[B]!;
      const delta = await scalar<number>("select private.ranked_elo_delta($1,$2,1,24) as value", [a.before, b.before]);
      assert.equal(a.after, a.before + delta); assert.equal(b.after, Math.max(0, b.before - delta));
    }
    assert.equal(await scalar("select coalesce(sum(awarded_points),0)::integer as value from private.arena_time_instances where match_id=$1 and user_id=$2", [id, A]), 1000);
    const history = JSON.stringify(ended.match!.result);
    await call(A, "restore", { match_id: id }); assert.equal(JSON.stringify((await call(A, "restore", { match_id: id })).match!.result), history);
    await call(A, "rematch", { match_id: id, decision: "request" });
    const again = await call(B, "rematch", { match_id: id, decision: "accept" });
    assert.notEqual(again.match!.id, id); assert.equal(again.match!.mode, mode); assert.equal(again.scoring_version, 2);
    assert.deepEqual(await scalar("select rules->'question_points' as value from private.arena_time_decks where match_id=$1", [again.match!.id]), rules.question_points);
    await advance(3); const newA = await call(A, "restore"); const newB = await call(B, "restore");
    assert.equal(newA.question!.id, newB.question!.id); assert.equal(newA.question!.base_points, newB.question!.base_points);
  });

  test(`${mode}: fewer hard correct answers can win; RP still uses outcomes, not points or margin`, async () => {
    let s = await fresh(mode);
    for (let level = 1;level <= 5;level++) { s = await answer(A, level <= 4); await answer(B, level >= 3); }
    const ended = await finish(s); assert.equal(ended.match!.result!.winner, B);
    const [a, b] = [A, B].map(u => ended.match!.result!.players.find(p => p.user_id === u)!);
    assert.ok(a);
    assert.ok(b);
    assert.deepEqual([a.correct, a.score, b.correct, b.score], [4, 700, 3, 750]); assert.ok(ended.match!.result!.ranked && ended.match!.result!.ranked.counted);
  });
}

test("frozen points survive bank difficulty/config changes; scoring rules and question deck cannot be rewritten", async () => {
  let s = await fresh("normal"); const id = s.match!.id;
  await db.query("update private.arena_time_questions set difficulty=5 where id=$1", [s.question!.id]);
  await db.exec("update private.arena_time_config set rules=jsonb_set(rules,'{points_correct}','99999')");
  s = await answer(A); assert.equal(s.feedback!.awarded_points, 100);
  const peer = await call(B, "restore"); assert.equal(peer.question!.base_points, 100);
  for (const query of ["update private.arena_time_decks set rules=jsonb_set(rules,'{question_points,SCORE-1}','300') where match_id=$1", "update private.arena_time_decks set rules=rules-'scoring_version'-'question_points' where match_id=$1"]) {
    await rejected(() => db.query(query, [id]), /Match scoring is frozen/);
  }
  await rejected(() => db.query("update private.arena_time_decks set question_ids=question_ids[2:5]||question_ids[1] where match_id=$1", [id]), /Match scoring is frozen/);
  await rejected(() => db.query("update arena_time_players set score=score+50 where match_id=$1 and user_id=$2", [id, A]), /Score ledger mismatch/);
  await rejected(() => db.query("update private.arena_time_instances set awarded_points=300 where match_id=$1 and user_id=$2 and submitted_at is not null", [id, A]), /Submitted answer is immutable/);
});

test("600ms gate, wrong-answer penalty, duplicate/foreign/token attacks and payload score/difficulty injection cannot bypass scoring", async () => {
  let s = await fresh("items"); const id = s.match!.id; const question = s.question!;
  const token = await scalar<string>("select choice_ids->>'A' as value from private.arena_time_instances where id=$1", [question.instance_id]);
  const payload = { match_id: id, instance_id: question.instance_id, choice_id: token };
  for (const injected of [{ score: 99999 }, { difficulty: 5 }, { difficulty_level: 5 }, { awarded_points: 300 }, { question_id: 'SCORE-5' }, { scoring_version: 1 }]) {
    assert.throws(() => validateTimeCommand({ action: 'answer', ...payload, ...injected }), /Unexpected/);
    await rejected(() => call(A, 'answer', { ...payload, ...injected }), /Unexpected answer fields/);
  }
  await rejected(() => call(A, 'answer', payload), /Question just opened/);
  await advance(0.6);
  await rejected(() => call(B, 'answer', payload), /Question access denied/);
  await rejected(() => call(A, 'answer', { ...payload, choice_id: 'A' }), /Choice unavailable/);
  await rejected(() => call(A, 'matchmake', { mode: 'items', duration_seconds: 180, question_id: 'SCORE-5', score: 300 }), /Unexpected fields/);
  await db.query("update private.arena_time_state set effect=jsonb_build_object('kind','blackout','until',private.arena_time_now()+interval '3 seconds') where match_id=$1 and user_id=$2", [id, A]);
  await rejected(() => call(A, 'answer', payload), /Blackout active/);
  await advance(3);
  const accepted = await call(A, 'answer', payload); assert.equal(accepted.feedback!.awarded_points, 100);
  await rejected(() => call(A, 'answer', payload), /Answer already locked/);
  s = await answer(B, false); assert.equal(Date.parse(s.own!.answer_available_at!) - Date.parse(s.server_now), 2500);
  const next = s.question!; await advance(0.6);
  const nextToken = await scalar<string>("select choice_ids->>'A' as value from private.arena_time_instances where id=$1", [next.instance_id]);
  await rejected(() => call(B, 'answer', { match_id: id, instance_id: next.instance_id, choice_id: nextToken }), /Incorrect answer penalty active/);
  assert.equal((await call(A, 'restore')).players.find(p => p.user_id === A)!.score, 100);
});

test("invalid/unknown version or missing/malformed frozen scores fail closed, and fewer than five attempts still excludes RP", async () => {
  for (const rules of [{ scoring_version: null }, { scoring_version: 3 }, { scoring_version: 2, question_points: {} }, { scoring_version: 2, question_points: { q: 999 } }, { scoring_version: 2, question_points: { q: '300' } }]) {
    await rejected(() => scalar("select private.arena_time_base_points($1::jsonb,'q') as value", [JSON.stringify(rules)]), /Unsupported scoring version|Missing frozen question score/);
    assert.equal(await scalar("select private.arena_time_scoring_valid($1::jsonb,array['q']) as value", [JSON.stringify(rules)]), false);
  }
  assert.equal(await scalar("select private.arena_time_base_points('{}','any') as value"), 100);
  const s = await fresh("normal"); await answer(A); await answer(B);
  const ended = await finish(s); assert.equal(ended.match!.result!.ranked && ended.match!.result!.ranked.counted, false);
  assert.equal(ended.match!.result!.ranked && ended.match!.result!.ranked.reason, 'insufficient_activity');
});

test("rematch of a historical fixed-100 match creates V2 without rewriting the original result", async () => {
  await call(A, "leave", { match_id: oldActive });
  const prior = await scalar("select result as value from arena_time_matches where id=$1", [oldCompleted]);
  await call(A, "rematch", { match_id: oldCompleted, decision: "request" });
  const next = await call(B, "rematch", { match_id: oldCompleted, decision: "accept" });
  assert.equal(next.scoring_version, 2);
  assert.equal(next.match!.mode, "normal");
  assert.deepEqual(await scalar("select result as value from arena_time_matches where id=$1", [oldCompleted]), prior);
  assert.equal(await scalar("select rules ? 'scoring_version' as value from private.arena_time_decks where match_id=$1", [oldCompleted]), false);
});

for (const mode of ["normal", "items"] as const)
  test(`${mode}: equal weighted totals remain a draw despite different correct counts`, async () => {
    let s = await fresh(mode);
    for (let level = 1; level <= 5; level++) {
      s = await answer(A, level <= 4);
      await answer(B, [2, 4, 5].includes(level));
    }
    const ended = await finish(s);
    const players = ended.match!.result!.players;
    assert.equal(ended.match!.result!.winner, null);
    assert.deepEqual([players.find(p => p.user_id === A)!.score, players.find(p => p.user_id === B)!.score], [700, 700]);
  });


test("prepared post-migration inspection is read-only and confirms integrity and private scoring permissions", () => {
  const integrity = verificationRows.find(row => "integrity" in row)!.integrity as Record<string, number>;
  assert.deepEqual([integrity.questions, integrity.eligible, integrity.held], [75, 74, 1]);
  assert.equal(integrity.invalid_decks, 0);
  assert.equal(integrity.legacy_score_mismatches, 0);
  assert.equal(integrity.v2_ledger_mismatches, 0);
  assert.equal(integrity.missing_question_references, 0);
  assert.deepEqual(verificationRows.filter(row => "base_points" in row).map(row => row.base_points), [100, 150, 200, 250, 300]);
  for (const row of verificationRows.filter(row => "role_name" in row)) {
    assert.equal(row.private_scoring_helper, false);
    assert.equal(row.direct_deck_update, false);
    assert.equal(row.direct_answer_update, false);
    assert.equal(row.gameplay_rpc, row.role_name === "service_role");
  }
});
