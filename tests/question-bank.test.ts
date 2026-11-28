import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import {
  parseImport,
  type ImportBank,
} from "../src/features/question-bank/schema";
import { validateMath } from "../src/features/question-bank/math";
import { MathText } from "../src/components/questions/math-text";
import { setupBattleDb, A, B, C, sessionId } from "./helpers/battle-db";
import type { TimeSnapshot } from "../src/features/time-attack/types";
const example = parseImport(
  JSON.parse(readFileSync("data/question-bank/example.json", "utf8")),
);
test("mixed English, inline/display LaTeX, Unicode and escaped currency render safely", () => {
  const html = renderToStaticMarkup(
    createElement(MathText, {
      text: String.raw`Find $\frac{1}{2}$ then $$x^2$$. Unicode x→2; cost \$5. <script>alert(1)</script>`,
    }),
  );
  assert.match(html, /katex-mathml/);
  assert.match(html, /katex-display/);
  assert.match(html, /Find/);
  assert.match(html, /x→2/);
  assert.match(html, /cost \$5/);
  assert.doesNotMatch(html, /<script>/);
  validateMath(String.raw`Use \(x+1\) and \[x^2\].`);
});
test("malformed math is rejected and rendering falls back without crashing", () => {
  for (const text of [
    "$x",
    "$\\frac{$",
    "$$ $$",
    "x \\)",
    "$\\unknowncommand{x}$",
  ]) {
    assert.throws(() => validateMath(text));
    assert.match(
      renderToStaticMarkup(createElement(MathText, { text })),
      /data-math-error/,
    );
  }
  const html = renderToStaticMarkup(
    createElement(MathText, {
      text: String.raw`$\href{javascript:alert(1)}{click}$`,
    }),
  );
  assert.doesNotMatch(html, /href="javascript:/);
});
test("imports reject all malformed records, extra/missing/equivalent options, statuses, assets and duplicate content", () => {
  const mutations: ((b: ImportBank) => void)[] = [
    (b) => {
      b.questions[0]!.unit = 5;
    },
    (b) => {
      b.questions[0]!.difficulty_level = 1.5;
    },
    (b) => {
      Reflect.deleteProperty(b.questions[0]!.answer_options, "D");
    },
    (b) => {
      Reflect.set(b.questions[0]!.answer_options, "E", "$9$");
    },
    (b) => {
      b.questions[0]!.answer_options.D = "\\( 11 \\)";
    },
    (b) => {
      b.questions[0]!.prompt_latex = "$\\frac{$";
    },
    (b) => {
      b.questions[0]!.publication_status = "published";
    },
    (b) => {
      b.questions[0]!.assets = [
        { type: "graph", src: "https://example.com/answer.png", alt: "graph" },
      ];
    },
    (b) => {
      b.questions[0]!.assets = [
        {
          type: "table",
          headers: ["x"],
          rows: [["1", "2"]],
          caption: "Values",
        },
      ];
    },
    (b) => {
      b.questions.push(structuredClone(b.questions[0]!));
    },
    (b) => {
      const q = structuredClone(b.questions[0]!);
      q.question_id = "OTHER-ID";
      q.prompt_latex = q.prompt_latex.toUpperCase().replaceAll(" ", "  ");
      b.questions.push(q);
    },
  ];
  for (const mutate of mutations) {
    const bank = structuredClone(example);
    mutate(bank);
    assert.throws(() => parseImport(bank));
  }
  const invalid = structuredClone(example);
  invalid.questions[0]!.unit = 8;
  const second = structuredClone(example.questions[0]!);
  second.question_id = "OTHER-ID";
  second.prompt_latex = "$x";
  invalid.questions.push(second);
  assert.throws(() => parseImport(invalid), /Record 1:.*\nRecord 2:/);
});
const db = new PGlite();
let timeoutDefaults: { lock_timeout: string; statement_timeout: string };
let migrationTimeoutObservations: {
  phase: string;
  lock_ms: number;
  statement_ms: number;
}[];
let postMigrationVerification: Record<string, unknown>[];
before(async () => {
  await setupBattleDb(
    db,
    true,
    true,
    async (fixture, file) => {
      if (!file.endsWith("_versioned_question_bank.sql")) return;
      timeoutDefaults = (
        await fixture.query<{
          lock_timeout: string;
          statement_timeout: string;
        }>(
          "select current_setting('lock_timeout') as lock_timeout,current_setting('statement_timeout') as statement_timeout",
        )
      ).rows[0]!;
      // Observe the real DDL and 75-row backfill, rather than checking SQL text.
      await fixture.exec(`
      create temp table fixture_migration_limits(phase text,lock_ms integer,statement_ms integer);
      create function public.fixture_observe_migration_ddl() returns event_trigger language plpgsql as $$
      begin
        insert into pg_temp.fixture_migration_limits values('ddl',extract(epoch from current_setting('lock_timeout')::interval)*1000,extract(epoch from current_setting('statement_timeout')::interval)*1000);
      end;$$;
      create function public.fixture_observe_migration_backfill() returns trigger language plpgsql as $$
      begin
        insert into pg_temp.fixture_migration_limits values('backfill',extract(epoch from current_setting('lock_timeout')::interval)*1000,extract(epoch from current_setting('statement_timeout')::interval)*1000);
        return new;
      end;$$;
      create trigger fixture_observe_backfill before update on private.arena_time_questions for each row execute function public.fixture_observe_migration_backfill();
      create event trigger fixture_observe_ddl on ddl_command_start execute function public.fixture_observe_migration_ddl();
    `);
    },
    true,
  );
  migrationTimeoutObservations = (
    await db.query<{ phase: string; lock_ms: number; statement_ms: number }>(
      "select * from pg_temp.fixture_migration_limits",
    )
  ).rows;
  await db.exec(`drop event trigger fixture_observe_ddl;
    drop trigger fixture_observe_backfill on private.arena_time_questions;
    drop function public.fixture_observe_migration_ddl();
    drop function public.fixture_observe_migration_backfill();`);
  await db.exec(
    `create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select coalesce(nullif(current_setting('fixture.bank_now',true),'' )::timestamptz,clock_timestamp())$$`,
  );
  postMigrationVerification = (
    await db.exec(
      readFileSync("supabase/operations/verify-question-bank.sql", "utf8"),
    )
  ).flatMap((result) => result.rows);
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await db.query(
    "select set_config('fixture.bank_now','2095-01-10T00:00:00Z',true)",
  );
});
afterEach(() => db.exec("rollback"));
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
async function asRole<T>(
  user: string,
  role: "authenticated" | "anon",
  sql: string,
  args: unknown[] = [],
) {
  await db.exec("savepoint role_call");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: user,
        session_id: sessionId(user),
        amr: [{ method: "oauth" }],
      }),
    ]);
    await db.exec(`set local role ${role}`);
    const value = await scalar<T>(sql, args);
    await db.exec("reset role; release role_call");
    return value;
  } catch (e) {
    await db.exec("rollback to role_call; reset role; release role_call");
    throw e;
  }
}
const admin = () =>
  db.query("update profiles set role='admin' where id=$1", [C]);
const importBank = (bank = example) =>
  asRole<number>(
    C,
    "authenticated",
    "select question_bank_import($1::jsonb) as value",
    [JSON.stringify(bank.questions)],
  );
const transition = (id: string, action: string, revision: number | null) =>
  asRole(
    C,
    "authenticated",
    "select question_bank_transition($1,$2,$3) as value",
    [id, action, revision],
  );
const call = (user: string, action: string, payload = {}) =>
  scalar<TimeSnapshot>("select arena_time_request($1,$2,$3::jsonb) as value", [
    user,
    action,
    JSON.stringify(payload),
  ]);
const advance = (seconds: number) =>
  db.query(
    "select set_config('fixture.bank_now',(private.arena_time_now()+$1*interval '1 second')::text,true)",
    [seconds],
  );
test("migration limits cover DDL and the full backfill, then reset at commit", async () => {
  assert.ok(migrationTimeoutObservations.some((row) => row.phase === "ddl"));
  assert.equal(
    migrationTimeoutObservations.filter((row) => row.phase === "backfill")
      .length,
    75,
  );
  for (const row of migrationTimeoutObservations) {
    assert.equal(row.lock_ms, 5000);
    assert.equal(row.statement_ms, 60000);
  }
  assert.deepEqual(
    (
      await db.query(
        "select current_setting('lock_timeout') as lock_timeout,current_setting('statement_timeout') as statement_timeout",
      )
    ).rows[0],
    timeoutDefaults,
  );
});
test("post-migration inspection runs read-only and reports the original bank and authorization boundaries", () => {
  assert.deepEqual(
    postMigrationVerification.find((row) => row.bank_verification)
      ?.bank_verification,
    {
      transaction_read_only: true,
      total_questions: 75,
      legacy_questions: 75,
      eligible_published_validated: 74,
      held_rejected_draft: 1,
      unexpected_v1_records: 0,
    },
  );
  assert.equal(
    Number(
      postMigrationVerification.find((row) => "initial_audit_rows" in row)
        ?.initial_audit_rows,
    ),
    0,
  );
  assert.ok(
    postMigrationVerification.find(
      (row) => row.rejects_null_and_stale_revisions === true,
    ),
  );
  const grants = postMigrationVerification.filter(
    (row) => "can_execute" in row,
  );
  assert.equal(grants.length, 9);
  for (const row of grants)
    assert.equal(row.can_execute, row.role_name === "authenticated");
  for (const row of postMigrationVerification.filter(
    (row) => "can_read" in row,
  )) {
    for (const operation of [
      "can_read",
      "can_insert",
      "can_update",
      "can_delete",
    ])
      assert.equal(row[operation], false);
  }
  for (const row of postMigrationVerification.filter(
    (row) => "has_admin_guard" in row,
  ))
    assert.equal(row.has_admin_guard, true);
});
test("NULL and stale revisions never change lifecycle state or write audit rows; matching revisions succeed", async () => {
  await admin();
  await importBank();
  const id = example.questions[0]!.question_id;
  const state = () =>
    scalar(
      "select jsonb_build_object('question',to_jsonb(q),'audit_count',(select count(*) from private.question_bank_audit)) as value from private.arena_time_questions q where id=$1",
      [id],
    );
  for (const [action, revision] of [
    ["validate", 1],
    ["publish", 2],
    ["archive", 3],
  ] as const) {
    const before = await state();
    for (const invalidRevision of [null, revision - 1]) {
      await assert.rejects(
        transition(id, action, invalidRevision),
        /Stale revision/,
      );
      assert.deepEqual(await state(), before);
    }
    await transition(id, action, revision);
    assert.equal(
      await scalar(
        "select revision as value from private.arena_time_questions where id=$1",
        [id],
      ),
      revision + 1,
    );
  }
  assert.equal(
    await scalar(
      "select publication_status as value from private.arena_time_questions where id=$1",
      [id],
    ),
    "archived",
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.question_bank_audit",
    ),
    4,
  );
});
test("revision arguments cannot bypass administrator authorization, anonymous denial or revoked-session checks", async () => {
  await admin();
  await importBank();
  const id = example.questions[0]!.question_id;
  for (const revision of [null, 1]) {
    await assert.rejects(
      asRole(
        A,
        "authenticated",
        "select question_bank_transition($1,'validate',$2) as value",
        [id, revision],
      ),
      /administrator/,
    );
    await assert.rejects(
      asRole(
        C,
        "anon",
        "select question_bank_transition($1,'validate',$2) as value",
        [id, revision],
      ),
      /permission denied/,
    );
  }
  assert.equal(
    await scalar(
      "select has_function_privilege('service_role','public.question_bank_transition(text,text,integer)','execute') as value",
    ),
    false,
  );
  await db.query("delete from auth.sessions where user_id=$1", [C]);
  await assert.rejects(
    transition(id, "validate", 1),
    /School session required/,
  );
  assert.equal(
    await scalar(
      "select revision as value from private.arena_time_questions where id=$1",
      [id],
    ),
    1,
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.question_bank_audit",
    ),
    1,
  );
});
test("migration preserves existing bank, review hold, profiles, RP and private privileges", async () => {
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.arena_time_questions",
    ),
    75,
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.arena_time_questions where publication_status='published' and validation_status='validated'",
    ),
    74,
  );
  assert.equal(
    await scalar(
      "select publication_status as value from private.arena_time_questions where review_hold is not null",
    ),
    "draft",
  );
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(
      await scalar(
        "select has_table_privilege($1,'private.arena_time_questions','select') as value",
        [role],
      ),
      false,
    );
    assert.equal(
      await scalar(
        "select has_table_privilege($1,'private.question_bank_audit','select') as value",
        [role],
      ),
      false,
    );
  }
  await assert.rejects(
    asRole(A, "authenticated", "select question_bank_list() as value"),
    /administrator/,
  );
  await assert.rejects(
    asRole(C, "anon", "select question_bank_list() as value"),
    /permission denied/,
  );
  await assert.rejects(importBank(), /administrator/);
});
test("atomic import never trusts publication flags, detects duplicate IDs/content and prevents stale/premature publication", async () => {
  await admin();
  const snapshot = await scalar(
    "select jsonb_agg(to_jsonb(p) order by id) as value from profiles p",
  );
  const bank = structuredClone(example);
  bank.questions[0]!.validation_status = "validated";
  bank.questions[0]!.publication_status = "published";
  assert.equal(await importBank(bank), 1);
  const id = bank.questions[0]!.question_id;
  assert.equal(
    await scalar(
      "select publication_status as value from private.arena_time_questions where id=$1",
      [id],
    ),
    "draft",
  );
  assert.equal(
    await scalar(
      "select validation_status as value from private.arena_time_questions where id=$1",
      [id],
    ),
    "unvalidated",
  );
  await assert.rejects(transition(id, "publish", 1), /Invalid lifecycle/);
  await assert.rejects(importBank(), /Duplicate/);
  const dup = structuredClone(example);
  dup.questions[0]!.question_id = "ANOTHER-ID";
  await assert.rejects(importBank(dup), /Duplicate/);
  const partial = structuredClone(example);
  partial.questions[0]!.question_id = "UNIQUE-ID";
  partial.questions[0]!.prompt_latex = "A unique example $x$.";
  partial.questions.push(example.questions[0]!);
  await assert.rejects(importBank(partial), /Duplicate/);
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.arena_time_questions where id='UNIQUE-ID'",
    ),
    0,
  );
  await transition(id, "validate", 1);
  await assert.rejects(transition(id, "publish", 1), /Stale/);
  await transition(id, "publish", 2);
  assert.deepEqual(
    await scalar(
      "select jsonb_agg(to_jsonb(p) order by id) as value from profiles p",
    ),
    snapshot,
  );
  assert.equal(
    await scalar(
      "select count(*)::integer as value from private.question_bank_audit",
    ),
    3,
  );
});
for (const mode of ["normal", "items"] as const)
  test(`${mode}: published v1 table/graph question works with server grading and delayed explanations`, async () => {
    await db.exec(
      `create or replace function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select private.arena_time_now()$$`,
    );
    // Disposable in-memory fixture only; never run this test activation against a linked project.
    await scalar(
      "select private.activate_unified_ranked_test('2095-01-01','RESET CURRENT TEST SEASON TO ZERO') as value",
    );
    await admin();
    const bank = structuredClone(example);
    bank.questions[0]!.assets = [
      {
        type: "table",
        caption: "Values",
        headers: ["$x$", "$f(x)$"],
        rows: [["$2$", "$7$"]],
      },
      {
        type: "graph",
        src: "/question-assets/example.png",
        alt: "Example graph",
      },
    ];
    await importBank(bank);
    const id = bank.questions[0]!.question_id;
    // Imported drafts must never enter initial matchmaking decks.
    let s = await call(A, "matchmake", { mode, duration_seconds: 180 });
    await call(B, "matchmake", { mode, duration_seconds: 180 });
    assert.equal(
      await scalar(
        "select $2=any(question_ids) as value from private.arena_time_decks where match_id=$1",
        [s.match!.id, id],
      ),
      false,
    );
    await transition(id, "validate", 1);
    await transition(id, "publish", 2);
    await db.query(
      "update private.arena_time_decks set question_ids=array[$2] where match_id=$1",
      [s.match!.id, id],
    );
    await call(A, "ready", { match_id: s.match!.id });
    await call(B, "ready", { match_id: s.match!.id });
    await advance(3);
    s = await call(A, "restore");
    assert.equal(s.question!.id, id);
    assert.deepEqual(s.question!.assets, bank.questions[0]!.assets);
    assert.equal(s.feedback, null);
    assert.ok(!JSON.stringify(s).includes("correct_answer"));
    assert.ok(
      !JSON.stringify(s).includes(
        bank.questions[0]!.detailed_explanation_latex,
      ),
    );
    assert.ok(
      s.question!.choices.every((c) => !["A", "B", "C", "D"].includes(c.id)),
    );
    const correctToken = await scalar<string>(
      "select choice_ids->>'C' as value from private.arena_time_instances where id=$1",
      [s.question!.instance_id],
    );
    await advance(1);
    await db.exec("savepoint forged_key");
    await assert.rejects(
      call(A, "answer", {
        match_id: s.match!.id,
        instance_id: s.question!.instance_id,
        choice_id: "C",
      }),
      /Choice unavailable/,
    );
    await db.exec("rollback to forged_key; release forged_key");
    const after = await call(A, "answer", {
      match_id: s.match!.id,
      instance_id: s.question!.instance_id,
      choice_id: correctToken,
    });
    assert.equal(after.feedback!.correct, true);
    assert.equal(
      after.feedback!.explanation,
      bank.questions[0]!.detailed_explanation_latex,
    );
    assert.equal(after.players.find((p) => p.user_id === A)!.score, 100);
    const peer = await call(B, "restore");
    assert.equal(peer.feedback, null);
    // Already-issued questions can still be graded when the whole deck is withdrawn.
    await transition(id, "archive", 3);
    await advance(1);
    const nextToken = await scalar<string>(
      "select choice_ids->>'C' as value from private.arena_time_instances where id=$1",
      [after.question!.instance_id],
    );
    const archived = await call(A, "answer", {
      match_id: s.match!.id,
      instance_id: after.question!.instance_id,
      choice_id: nextToken,
    });
    assert.equal(archived.feedback!.correct, true);
    assert.equal(archived.question, null);
    assert.equal(archived.players.find((p) => p.user_id === A)!.score, 200);
    // Forged canonical keys cannot bypass opaque server-side mappings.
    await advance(1);
    await assert.rejects(
      asRole(
        A,
        "authenticated",
        "select arena_time_request($1,'answer',$2) as value",
        [
          A,
          JSON.stringify({
            match_id: s.match!.id,
            instance_id: after.question!.instance_id,
            choice_id: "C",
          }),
        ],
      ),
      /permission denied/,
    );
  });

test("database import independently rejects malformed options and assets without partial writes", async () => {
  await admin();
  for (const mutate of [
    (q: ImportBank["questions"][number]) => {
      Reflect.deleteProperty(q.answer_options, "D");
    },
    (q: ImportBank["questions"][number]) => {
      q.answer_options.D = q.answer_options.A;
    },
    (q: ImportBank["questions"][number]) => {
      q.assets = [
        { type: "graph", src: "https://example.com/graph.png", alt: "Graph" },
      ];
    },
    (q: ImportBank["questions"][number]) => {
      q.assets = [
        {
          type: "table",
          headers: ["$x$"],
          rows: [["1", "2"]],
          caption: "Values",
        },
      ];
    },
  ]) {
    const bank = structuredClone(example);
    mutate(bank.questions[0]!);
    await assert.rejects(importBank(bank));
    assert.equal(
      await scalar(
        "select count(*)::integer as value from private.arena_time_questions where schema_version='1.0'",
      ),
      0,
    );
  }
});

test("different table/graph content distinguishes identical prompts while caption-only changes remain duplicates", async () => {
  const bank = structuredClone(example);
  bank.questions[0]!.representation_type = "tabular";
  bank.questions[0]!.assets = [
    { type: "table", caption: "Values", headers: ["x"], rows: [["1"]] },
  ];
  const other = structuredClone(bank.questions[0]!);
  other.question_id = "DIFFERENT-TABLE";
  other.assets = [
    { type: "table", caption: "Values", headers: ["x"], rows: [["2"]] },
  ];
  bank.questions.push(other);
  assert.equal(parseImport(bank).questions.length, 2);
  await admin();
  assert.equal(await importBank(bank), 2);
  const duplicate = structuredClone(bank);
  duplicate.questions = [structuredClone(bank.questions[0]!)];
  duplicate.questions[0]!.question_id = "CAPTION-ONLY";
  (duplicate.questions[0]!.assets![0] as { caption: string }).caption =
    "Another caption";
  await assert.rejects(importBank(duplicate), /Duplicate/);
});
