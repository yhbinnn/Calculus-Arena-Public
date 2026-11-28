import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B, C, sessionId } from "./helpers/battle-db";
import { parseBankImport, type ImageQuestionRecord } from "../src/features/question-bank/schema";
import { validateTimeCommand } from "../src/features/time-attack/request";
import type { TimeSnapshot } from "../src/features/time-attack/types";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";

function record(n: number, count: 4 | 5, unit = 10): ImageQuestionRecord {
  const id = `CA-0123456789abcdef-Q${String(n).padStart(4, "0")}`;
  return {
    schema_version: "2.0", question_id: id, image_path: `images/${id}.png`,
    image_sha256: n.toString(16).padStart(64, "0"), image_width: 1626, image_height: 788,
    unit, topic: "Fixture problem", difficulty: n % 5 + 1, option_count: count,
    choice_labels: count === 5 ? ["A", "B", "C", "D", "E"] : ["A", "B", "C", "D"],
    correct_answer: count === 5 ? "E" : "D",
    validation_status: "validated", publication_status: "draft",
  };
}

test("source array and versioned image envelope preserve labels, IDs and keys and omit evidence", () => {
  const five = record(1, 5);
  const four = record(2, 4);
  const { schema_version: version, publication_status: status, ...raw } = five;
  assert.equal(version, "2.0");
  assert.equal(status, "draft");
  const source = { ...raw, source_pdf: "review.pdf", answer_evidence_ref: "private evidence" };
  assert.deepEqual(parseBankImport([source]).questions, [five]);
  assert.deepEqual(parseBankImport({ schema_version: "2.0", questions: [four, five] }).questions, [four, five]);
  for (const invalid of [
    { ...five, image_path: "../questions.png" },
    { ...five, image_path: four.image_path },
    { ...five, image_width: 0 },
    { ...five, unit: 11 },
    { ...five, choice_labels: ["B", "A", "C", "D", "E"] },
    { ...four, correct_answer: "E" },
    { ...four, answer_options: { A: "invented" } },
  ]) assert.throws(() => parseBankImport([invalid]), /Record 1/);
  assert.throws(() => parseBankImport([five, five]), /Duplicate/);
  assert.throws(() => parseBankImport([five, { ...four, image_sha256: five.image_sha256 }]), /Duplicate/);
});

const db = new PGlite();
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
const clock = (stamp: string) => scalar("select set_config('fixture.image_now',$1,true) as value", [stamp]);
const advance = (seconds: number) => scalar("select set_config('fixture.image_now',(private.arena_time_now()+$1*interval '1 second')::text,true) as value", [seconds]);

async function asRole<T>(role: "authenticated" | "service_role", sql: string, args: unknown[]) {
  await db.exec("savepoint image_call");
  try {
    await db.exec(`set local role ${role}`);
    const result = await scalar<T>(sql, args);
    await db.exec("reset role; release image_call");
    return result;
  } catch (error) {
    await db.exec("rollback to image_call; release image_call");
    throw error;
  }
}
const call = (user: string, action: string, payload: object = {}) =>
  asRole<TimeSnapshot>("service_role", "select arena_time_request($1,$2,$3::jsonb) as value", [user, action, JSON.stringify(payload)]);
const importQuestions = (questions: unknown[]) =>
  asRole<number>("authenticated", "select question_bank_import($1::jsonb) as value", [JSON.stringify(questions)]);
const transition = (id: string, action: string, rev: number) =>
  asRole("authenticated", "select question_bank_transition($1,$2,$3) as value", [id, action, rev]);
const settings = (unit: number) => ({ mode: "items", duration_seconds: 210, unit_scope: unit });

before(async () => {
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true, true, true);
  await db.exec(`create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select current_setting('fixture.image_now')::timestamptz$$;
  create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$;`);
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await clock("2096-01-10T00:00:00Z");
  await scalar("select private.activate_unified_ranked_test('2096-01-01','RESET CURRENT TEST SEASON TO ZERO') as value");
  await db.query("update profiles set role='admin' where id=$1", [C]);
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ sub: C, session_id: sessionId(C), amr: [{ method: "oauth" }] }),
  ]);
});
afterEach(() => db.exec("rollback"));

test("image import preserves existing questions, validates SQL inputs and rolls back duplicates", async () => {
  const existing = await scalar("select jsonb_agg(to_jsonb(q) order by id) as value from private.arena_time_questions q");
  const five = { ...record(1, 5), publication_status: "published" };
  await assert.rejects(importQuestions([record(2, 4), { ...record(1, 4), correct_answer: "E" }]), /Invalid image-question record/);
  await assert.rejects(importQuestions([{ ...five, image_path: "../escape.png" }]), /Invalid image-question record/);
  assert.equal(await importQuestions([five]), 1);
  await assert.rejects(importQuestions([record(2, 4), five]), /duplicate key/);
  await assert.rejects(importQuestions([{ ...record(2, 4), image_sha256: five.image_sha256 }]), /duplicate key/);
  assert.deepEqual(await scalar("select jsonb_agg(to_jsonb(q) order by id) as value from private.arena_time_questions q where schema_version<>'2.0'"), existing);
  const rows = await asRole<(ImageQuestionRecord & { revision: number })[]>("authenticated",
    "select question_bank_list() as value", []);
  assert.deepEqual(rows.filter(q => q.schema_version === "2.0"), [
    { ...five, publication_status: "draft", validation_status: "unvalidated", revision: 1 },
  ]);
  await assert.rejects(transition(five.question_id, "publish", 1), /Invalid lifecycle/);
  await transition(five.question_id, "validate", 1);
  await transition(five.question_id, "publish", 2);
});

for (const count of [4, 5] as const) test(`Legacy image-compatible fixture: ${count} printed choices survive 50/50 and Shuffle and grade by token`, async () => {
  const selected = validateTimeCommand({ action: "matchmake", ...settings(1) });
  assert.throws(() => validateTimeCommand({ action: "matchmake", ...settings(10) }), /Coming Soon/);
  assert.equal(selected.action, "matchmake");
  assert.throws(() => validateTimeCommand({ action: "matchmake", ...settings(11) }));
  const bank = [record(1, count), record(2, count), record(3, count), record(4, count), record(5, count, 9)];
  await importQuestions(bank);
  await assert.rejects(call(A, "matchmake", settings(10)), /Not enough eligible questions/);
  for (const q of bank) {
    await transition(q.question_id, "validate", 1);
    await transition(q.question_id, "publish", 2);
  }
  for (const unit of [8, 9]) await assert.rejects(call(A, "matchmake", settings(unit)), /Not enough eligible questions/);
  const first = await call(A, "matchmake", settings(10));
  const { id: match_id } = first.match!;
  assert.equal((await call(B, "matchmake", settings(10))).match!.id, match_id);
  await call(A, "ready", { match_id });
  const countdown = await call(B, "ready", { match_id });
  assert.equal(Date.parse(countdown.match!.ends_at!) - Date.parse(countdown.match!.started_at!), 210_000);
  await clock(countdown.match!.started_at!);
  await call(A, "restore");
  const initial = await call(B, "restore");
  const q = initial.question!;
  assert.equal(q.unit, 10);
  assert.equal(await scalar("select count(*)::int as value from private.arena_time_decks d join private.arena_time_questions q on q.id=any(d.question_ids) where d.match_id=$1 and q.unit=10", [match_id]), 4);
  assert.deepEqual(q.image, { src: `/question-assets/arena-bank/${q.id}.png`, width: 1626, height: 788 });
  assert.deepEqual(q.choices.map(c => c.label), bank[0]!.choice_labels);
  assert.ok(q.choices.every(c => c.text === undefined && c.id !== c.label && !c.disabled));
  assert.doesNotMatch(JSON.stringify(initial), /correct_answer|answer_evidence|image_sha256|source_pdf/);

  async function use(user: string, kind: string) {
    const item_id = await scalar<string>("insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,$3,private.arena_time_now()) returning id as value", [match_id,user,kind]);
    return call(user, "item", { match_id, item_id });
  }
  await db.exec("delete from private.arena_time_items");
  const halved = await use(B, "fifty_fifty");
  assert.deepEqual(halved.question!.image, q.image);
  assert.equal(halved.question!.choices.length, count);
  assert.equal(halved.question!.choices.filter(c => c.disabled).length, count - 2);
  const key = bank[0]!.correct_answer;
  assert.equal(halved.question!.choices.find(c => c.label === key)!.disabled, false);

  // A randomly drawn starting Shield lasts 20 seconds and correctly blocks Shuffle.
  await advance(21);
  await use(A, "shuffle");
  const shuffled = await call(B, "restore");
  assert.equal(shuffled.own!.effect?.kind, "shuffle");
  assert.deepEqual(shuffled.question!.image, q.image);
  assert.notDeepEqual(shuffled.question!.choices.filter(c => !c.disabled).map(c => c.label),
    halved.question!.choices.filter(c => !c.disabled).map(c => c.label));
  const sorted = (s: TimeSnapshot) => [...s.question!.choices].sort((a,b) => a.label!.localeCompare(b.label!));
  assert.deepEqual(sorted(shuffled), sorted(halved));

  const html = renderToStaticMarkup(createElement(TimeQuestionPanel, {
    snapshot: shuffled, busy: false, now: Date.parse(shuffled.server_now), onAnswer() {},
  }));
  assert.match(html, /width="1626" height="788"/);
  assert.match(html, /loading="eager"/);
  assert.match(html, /Enlarge image/);
  assert.equal((html.match(/type="radio"/g) ?? []).length, count);
  assert.equal((html.match(/<input[^>]*disabled=""[^>]*type="radio"|<input[^>]*type="radio"[^>]*disabled=""/g) ?? []).length, count - 2);
  assert.doesNotMatch(html, /combat-answer-text/);

  await advance(2);
  const instance_id = q.instance_id;
  await assert.rejects(call(B, "answer", { match_id, instance_id, choice_id: key }), /Choice unavailable/);
  const eliminated = shuffled.question!.choices.find(c => c.disabled)!;
  await assert.rejects(call(B, "answer", { match_id, instance_id, choice_id: eliminated.id }), /Choice unavailable/);
  const choice_id = shuffled.question!.choices.find(c => c.label === key)!.id;
  assert.deepEqual(validateTimeCommand({ action: "answer", match_id, instance_id, choice_id }),
    { action: "answer", match_id, instance_id, choice_id });
  const graded = await call(B, "answer", { match_id, instance_id, choice_id });
  assert.equal(graded.feedback?.correct, true);
  assert.equal(graded.feedback?.awarded_points, q.base_points);
  assert.equal(await scalar("select submitted_choice as value from private.arena_time_instances where id=$1", [instance_id]), key);
  assert.equal(graded.question!.unit, 10);
});

test("text questions still serve the original prompt and options and grade normally after the image migration", async () => {
  const first = await call(A, "matchmake", settings(1));
  const { id: match_id } = first.match!;
  await call(B, "matchmake", settings(1));
  await call(A, "ready", { match_id });
  const countdown = await call(B, "ready", { match_id });
  await clock(countdown.match!.started_at!);
  const snapshot = await call(A, "restore");
  const q = snapshot.question!;
  assert.equal(q.image, undefined);
  assert.equal(q.unit, 1);
  assert.ok(q.text.length > 0);
  assert.equal(q.choices.length, 4);
  assert.ok(q.choices.every(c => c.text && c.label === undefined));
  const choice_id = await scalar<string>(`select i.choice_ids->>q.correct_answer as value
    from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id where i.id=$1`, [q.instance_id]);
  await advance(1);
  const graded = await call(A, "answer", { match_id, instance_id: q.instance_id, choice_id });
  assert.equal(graded.feedback?.correct, true);
  assert.ok(graded.feedback?.explanation);
  assert.equal(graded.feedback?.awarded_points, q.base_points);
});
