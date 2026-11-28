import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B, OUT, sessionId } from "./helpers/battle-db";
import type { TimeSnapshot } from "../src/features/time-attack/types";

const db = new PGlite();
const personal = "fixture3@example.com"; // Disposable fixture, never production configuration.
before(async () => {
  await setupBattleDb(db);
  // Owner-only clock override in this disposable database, never exposed in application SQL.
  await db.exec(
    `create or replace function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select coalesce(nullif(current_setting('fixture.ta_now',true),'')::timestamptz,clock_timestamp())$$`,
  );
});
after(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
async function enable() {
  await db.query(
    "update private.school_settings set approved_email_exceptions=array[$1]",
    [personal],
  );
}
async function asUser<T>(
  id: string | null,
  action: () => Promise<T>,
  claims: object = {},
) {
  await db.exec(
    `savepoint identity;set local role ${id ? "authenticated" : "anon"}`,
  );
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: id,
      session_id: id ? sessionId(id) : null,
      amr: [{ method: "oauth" }],
      ...claims,
    }),
  ]);
  try {
    return await action();
  } finally {
    await db.exec("rollback to identity;release identity");
  }
}
const approved = (id: string | null, claims: object = {}) =>
  asUser(
    id,
    () => scalar<boolean>("select public.is_approved_student() as value"),
    claims,
  );
async function rejected(fn: () => Promise<unknown>, pattern: RegExp) {
  await db.exec("savepoint denied");
  try {
    await assert.rejects(fn(), pattern);
  } finally {
    await db.exec("rollback to denied;release denied");
  }
}
const time = (user: string, action: string, payload: object = {}) =>
  scalar<TimeSnapshot>("select arena_time_request($1,$2,$3::jsonb) as value", [
    user,
    action,
    JSON.stringify(payload),
  ]);
const advance = (seconds: number) =>
  db.query(
    "select set_config('fixture.ta_now',(private.arena_time_now()+$1*interval '1 second')::text,true)",
    [seconds],
  );

test("public Battle eligibility no longer depends on the legacy test flags", () => {
  const run=spawnSync(process.execPath,["--conditions=react-server","--import","tsx","--input-type=module","-e",`
    import assert from 'node:assert/strict';
    import {isBattleValidationAccount as allowed} from './src/features/battle/access.server.ts';
    process.env.NODE_ENV='production';
    delete process.env.BATTLE_VALIDATION_EMAILS;
    delete process.env.APPROVED_EMAIL_EXCEPTIONS;
    assert.equal(allowed('personal@example.com'),true);
    assert.equal(allowed('other@external.example'),true);
    assert.equal(allowed('a@@example.com'),false);
  `],{cwd:process.cwd(),encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
});

// These remaining database tests pin the archived school/exception migration.
test("empty exceptions preserve school-only access without altering existing profiles/XP/history", async () => {
  assert.equal(await approved(A), true);
  assert.equal(await approved(OUT), false);
  assert.equal(
    await scalar<number>(
      "select cardinality(approved_email_exceptions) as value from private.school_settings",
    ),
    0,
  );
  assert.equal(
    await scalar<number>("select count(*)::integer as value from profiles"),
    4,
  );
});

test("approved personal Google identity can onboard as a basic student without new elevated permissions", async () => {
  await enable();
  await db.query("delete from profiles where id=$1", [OUT]); // Only a disposable fixture.
  await asUser(OUT, async () => {
    const initial = (
      await db.query<{ role: string; total_xp: number }>(
        "select * from ensure_profile()",
      )
    ).rows[0]!;
    assert.equal(initial.role, "student");
    assert.equal(initial.total_xp, 0);
    await db.query(
      "select * from complete_onboarding('Test Person','Personal_Test')",
    );
    assert.equal(
      await scalar<boolean>(
        "select onboarding_completed as value from profiles",
      ),
      true,
    );
    assert.equal(
      await scalar<number>("select count(*)::integer as value from profiles"),
      1,
    );
    const peer = await db.query<Record<string, unknown>>(
      "select * from get_school_profile($1)",
      [A],
    );
    assert.equal(peer.rows.length, 1);
    assert.ok(!("email" in peer.rows[0]!));
    await rejected(
      () => db.exec("update profiles set role='admin'"),
      /permission denied/,
    );
  });
});

test("removing an exact email exception revokes direct RLS access without deleting its profile", async () => {
  await enable();
  assert.equal(await approved(OUT), true);
  await db.exec(
    "update private.school_settings set approved_email_exceptions='{}'",
  );
  assert.equal(await approved(OUT), false);
  assert.equal(await approved(A), true);
  assert.equal(
    await asUser(OUT, () =>
      scalar<number>("select count(*)::integer as value from profiles"),
    ),
    0,
  );
  assert.equal(
    await scalar<number>(
      "select count(*)::integer as value from profiles where id=$1",
      [OUT],
    ),
    1,
  );
});

test("an email exception never bypasses verified provider email, confirmation, ban or deletion checks", async () => {
  await enable();
  for (const statement of [
    `update auth.users set email_confirmed_at=null where id='${OUT}'`,
    `update auth.users set banned_until=now()+interval '1 day' where id='${OUT}'`,
    `update auth.users set deleted_at=now() where id='${OUT}'`,
    `update auth.users set raw_app_meta_data='{"provider":"email"}' where id='${OUT}'`,
    `update auth.identities set identity_data=identity_data||'{"email_verified":false}' where user_id='${OUT}'`,
    `update auth.identities set identity_data=identity_data||'{"email_verified":"true"}' where user_id='${OUT}'`,
    `update auth.identities set identity_data=identity_data||'{"email":"different@example.net"}' where user_id='${OUT}'`,
    `update auth.identities set provider='email' where user_id='${OUT}'`,
  ]) {
    await db.exec("savepoint verification");
    await db.exec(statement);
    assert.equal(await approved(OUT), false, statement);
    await db.exec("rollback to verification;release verification");
  }
  assert.equal(await approved(OUT, { amr: [{ method: "password" }] }), false);
  assert.equal(
    await approved(OUT, { session_id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }),
    false,
  );
  await db.query("delete from auth.sessions where user_id=$1", [OUT]);
  assert.equal(await approved(OUT), false);
});

test("user metadata and similar addresses cannot grant an exception", async () => {
  await db.query("update auth.users set raw_user_meta_data=$1 where id=$2", [
    JSON.stringify({
      approved_email_exceptions: [personal],
      role: "admin",
      email_verified: true,
      provider: "google",
    }),
    OUT,
  ]);
  assert.equal(await approved(OUT), false);
  await enable();
  await db.query("update auth.users set email=$1 where id=$2", [
    personal + ".attacker.net",
    OUT,
  ]);
  await db.query(
    "update auth.identities set identity_data=jsonb_set(identity_data,'{email}',to_jsonb($1::text)) where user_id=$2",
    [personal + ".attacker.net", OUT],
  );
  assert.equal(await approved(OUT), false);
});

test("browser/service roles cannot edit the existing private settings; RLS and RPC grants stay closed", async () => {
  for (const role of ["anon", "authenticated", "service_role"])
    assert.equal(
      await scalar<boolean>(
        "select has_table_privilege($1,'private.school_settings','select,insert,update,delete') as value",
        [role],
      ),
      false,
    );
  assert.equal(
    await scalar<boolean>(
      "select relrowsecurity as value from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname='school_settings'",
    ),
    true,
  );
  await assert.rejects(() => approved(null), /permission denied/);
  assert.equal(
    await scalar<boolean>(
      "select has_function_privilege('authenticated','private.is_school_identity(uuid)','execute') as value",
    ),
    false,
  );
});

for (const mode of ["normal", "items"])
  test(`mixed school/personal ${mode} battle grades, synchronizes and finalizes XP once under existing RLS`, async () => {
    await enable();
    const before = await scalar<string>(
      "select md5(string_agg(row(id,wins,losses,rating)::text,',' order by id)) as value from profiles",
    );
    let snapshot = await time(A, "matchmake", { mode, duration_seconds: 180 });
    const match = snapshot.match!.id;
    assert.equal(
      (await time(OUT, "matchmake", { mode, duration_seconds: 180 })).match!.id,
      match,
    );
    await time(A, "ready", { match_id: match });
    assert.equal(
      (await time(OUT, "ready", { match_id: match })).match!.status,
      "countdown",
    );
    await advance(3);
    await time(A, "restore");
    for (let n = 0; n < 5; n++) {
      snapshot = await time(OUT, "restore");
      await advance(1);
      const q = snapshot.question!;
      const choice = await scalar<string>(
        "select i.choice_ids->>b.correct_answer as value from private.arena_time_instances i join private.arena_time_questions b on b.id=i.question_id where i.id=$1",
        [q.instance_id],
      );
      snapshot = await time(OUT, "answer", {
        match_id: match,
        instance_id: q.instance_id,
        choice_id: choice,
      });
    }
    assert.equal(snapshot.players.find((p) => p.user_id === OUT)!.score, 500);
    assert.equal(
      (await time(A, "restore")).players.find((p) => p.user_id === OUT)!.score,
      500,
    );
    if (mode === "items") {
      const item = await scalar<string>(
        "insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values($1,$2,'blackout',private.arena_time_now()) returning id as value",
        [match, OUT],
      );
      await time(OUT, "item", { match_id: match, item_id: item });
      assert.equal((await time(A, "restore")).own!.effect!.kind, "blackout");
    } else assert.equal(snapshot.own!.inventory.length, 0);
    assert.equal(
      await asUser(OUT, () =>
        scalar<number>(
          "select count(*)::integer as value from arena_time_matches",
        ),
      ),
      1,
    );
    assert.equal(
      await asUser(B, () =>
        scalar<number>(
          "select count(*)::integer as value from arena_time_matches",
        ),
      ),
      0,
    );
    await db.query("select set_config('fixture.ta_now',$1,true)", [
      snapshot.match!.ends_at,
    ]);
    await db.query(
      "update private.arena_time_state set last_seen=private.arena_time_now() where match_id=$1",
      [match],
    );
    snapshot = await time(OUT, "restore");
    assert.equal(snapshot.match!.result!.winner, OUT);
    assert.equal(
      snapshot.match!.result!.players.find((p) => p.user_id === OUT)!.xp_earned,
      100,
    );
    await time(OUT, "restore");
    await time(A, "restore");
    assert.equal(
      await scalar<number>(
        "select total_xp as value from profiles where id=$1",
        [OUT],
      ),
      100,
    );
    assert.equal(
      await scalar<string>(
        "select md5(string_agg(row(id,wins,losses,rating)::text,',' order by id)) as value from profiles",
      ),
      before,
    );
  });

test("mixed school/personal Classic matchmaking and submissions retain server RPC checks", async () => {
  await enable();
  const match = await scalar<string>("select battle_matchmake($1) as value", [
    A,
  ]);
  assert.equal(
    await scalar<string>("select battle_matchmake($1) as value", [OUT]),
    match,
  );
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-interval '1 second' where id=$1",
    [match],
  );
  await db.query(
    "select battle_submit_answer($1,$2,'battle-q1','server-validated',true)",
    [OUT, match],
  );
  assert.equal(
    await scalar<number>(
      "select submitted_count as value from battle_match_players where match_id=$1 and user_id=$2",
      [match, OUT],
    ),
    1,
  );
  await db.exec(
    "update private.school_settings set approved_email_exceptions='{}'",
  );
  await rejected(
    () =>
      db.query(
        "select battle_submit_answer($1,$2,'battle-q2','server-validated',true)",
        [OUT, match],
      ),
    /School access required/,
  );
});
