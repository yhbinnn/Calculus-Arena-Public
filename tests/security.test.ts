import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Real embedded PostgreSQL executes the production migrations/RLS. These minimal schemas
// model Supabase-owned tables; live Auth and Storage integration still needs staging tests.
const db = new PGlite();
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const ADMIN = "55555555-5555-4555-8555-555555555555";
const session = (id: string) => `aaaaaaaa${id.slice(8)}`;

async function asUser<T>(
  id: string | null,
  action: () => Promise<T>,
  claims: Record<string, unknown> = {},
): Promise<T> {
  await db.exec(`begin; set local role ${id ? "authenticated" : "anon"};`);
  await db.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({
      sub: id,
      session_id: id ? session(id) : null,
      amr: [{ method: "oauth" }],
      ...claims,
    }),
  ]);
  try {
    return await action();
  } finally {
    await db.exec("rollback");
  }
}

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz, deleted_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
    create table auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users, provider text, identity_data jsonb);
    create table auth.sessions(id uuid primary key, user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public, storage to anon, authenticated;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid() primary key, bucket_id text, name text, unique(bucket_id, name));
    alter table storage.objects enable row level security;
    grant all on storage.objects to anon, authenticated;
    create policy test_broad_storage_access on storage.objects for all to anon, authenticated using (true) with check (true);
  `);
  for (const file of [
    "202609260001_profiles.sql",
    "202609260002_profile_storage.sql",
  ]) {
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  }
  for (const [id, email] of [
    [A, "a@school.example"],
    [B, "b@school.example"],
    [C, "c@school.example"],
    [OUTSIDER, "attacker@example.com"],
    [ADMIN, "admin@school.example"],
  ]) {
    await db.query(
      "insert into auth.users values ($1, $2, now(), null, null, '{\"provider\":\"google\"}', '{}')",
      [id, email],
    );
    await db.query(
      "insert into auth.identities(user_id, provider, identity_data) values ($1, 'google', $2)",
      [
        id,
        JSON.stringify({
          email,
          email_verified: true,
          full_name: "Test Student",
        }),
      ],
    );
    await db.query("insert into auth.sessions values ($1, $2)", [
      session(id!),
      id,
    ]);
  }
  for (const [id, nickname, role] of [
    [A, "Student_A", "student"],
    [B, "Student_B", "student"],
    [ADMIN, "Teacher", "admin"],
  ]) {
    await db.query(
      "insert into public.profiles(id, email, real_name, nickname, role, onboarding_completed) select id, email, 'Test Student', $2, $3, true from auth.users where id=$1",
      [id, nickname, role],
    );
    await db.query(
      "insert into storage.objects(bucket_id, name) values ('profile-photos', $1)",
      [`${id}/avatar.webp`],
    );
  }
});
after(async () => {
  await db.close();
});

test("approved verified Google school identity with a current OAuth session is required", async () => {
  const approval = async () =>
    (
      await db.query<{ ok: boolean }>(
        "select public.is_approved_student() as ok",
      )
    ).rows[0]?.ok;
  assert.equal(await asUser(A, approval), true);
  assert.equal(await asUser(OUTSIDER, approval), false);
  assert.equal(
    await asUser(A, approval, { amr: [{ method: "password" }] }),
    false,
  );
  assert.equal(
    await asUser(A, approval, { session_id: "revoked-session" }),
    false,
  );
  await assert.rejects(asUser(null, approval), /permission denied/);
});

test("identity verification cannot be bypassed with user metadata, email suffix tricks, or malformed metadata", async () => {
  for (const data of [
    { email: "a@evilschool.example", email_verified: true },
    { email: "a@school.example.external.example", email_verified: true },
    { email: "a@@school.example", email_verified: true },
    { email: "a@school.example", email_verified: false },
    { email: "a@school.example", email_verified: "true" },
    { email: null, email_verified: true },
    { email: { domain: "school.example" }, email_verified: true },
  ]) {
    await db.exec("begin");
    try {
      await db.query(
        'update auth.users set email=$1, raw_user_meta_data=\'{"provider":"google","email_verified":true,"role":"admin"}\' where id=$2',
        [typeof data.email === "string" ? data.email : null, A],
      );
      await db.query(
        "update auth.identities set identity_data=$1 where user_id=$2",
        [JSON.stringify(data), A],
      );
      await db.exec("set local role authenticated");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({
          sub: A,
          session_id: session(A),
          amr: [{ method: "oauth" }],
        }),
      ]);
      assert.equal(
        (
          await db.query<{ ok: boolean }>(
            "select public.is_approved_student() as ok",
          )
        ).rows[0]?.ok,
        false,
      );
    } finally {
      await db.exec("rollback");
    }
  }
});

test("profile creation derives identity, stays one-to-one, and preserves default statistics", async () => {
  await asUser(C, async () => {
    for (let n = 0; n < 2; n++)
      await db.query("select public.ensure_profile()");
    const rows = (
      await db.query<Record<string, unknown>>("select * from profiles")
    ).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, C);
    assert.equal(rows[0]?.email, "c@school.example");
    assert.equal(rows[0]?.role, "student");
    assert.equal(rows[0]?.rating, 1000);
    assert.equal(rows[0]?.wins, 0);
    assert.equal(rows[0]?.onboarding_completed, false);
    assert.equal(rows[0]?.real_name, "Test Student");
  });
  await assert.rejects(
    asUser(OUTSIDER, () => db.query("select public.ensure_profile()")),
    /School access required/,
  );
});

test("RLS reveals only the current user's complete profile", async () => {
  assert.deepEqual(
    (await asUser(A, () => db.query("select id from profiles"))).rows,
    [{ id: A }],
  );
  assert.equal(
    (await asUser(OUTSIDER, () => db.query("select * from profiles"))).rows
      .length,
    0,
  );
  await assert.rejects(
    asUser(null, () => db.query("select * from profiles")),
    /permission denied/,
  );
});

test("school profile projection excludes email, role and auth data; incomplete users cannot read peers", async () => {
  const peer = (
    await asUser(A, () =>
      db.query<Record<string, unknown>>(
        "select * from get_school_profile($1)",
        [B],
      ),
    )
  ).rows[0];
  assert.equal(peer?.nickname, "Student_B");
  assert.deepEqual(
    Object.keys(peer ?? {}).sort(),
    [
      "id",
      "real_name",
      "nickname",
      "profile_image_path",
      "wins",
      "losses",
      "rating",
      "current_streak",
      "best_streak",
    ].sort(),
  );
  assert.equal(
    (
      await asUser(C, () =>
        db.query("select * from get_school_profile($1)", [A]),
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await asUser(OUTSIDER, () =>
        db.query("select * from get_school_profile($1)", [A]),
      )
    ).rows.length,
    0,
  );
});

test("all direct profile modifications are blocked, including protected columns and cross-user writes", async () => {
  for (const assignment of [
    "wins=9",
    "losses=9",
    "rating=9999",
    "current_streak=2",
    "best_streak=9",
    "role='admin'",
    "email='forged@school.example'",
    "real_name='Forged Name'",
    "nickname='Forged'",
    "onboarding_completed=false",
    `id='${C}'`,
    `profile_image_path='${B}/avatar.webp'`,
    "created_at=now()",
    "updated_at=now()",
  ]) {
    await assert.rejects(
      asUser(A, () =>
        db.query(`update profiles set ${assignment} where id=$1`, [A]),
      ),
      /permission denied/,
    );
  }
  await assert.rejects(
    asUser(A, () =>
      db.query("update profiles set nickname='Forged' where id=$1", [B]),
    ),
    /permission denied/,
  );
  await assert.rejects(
    asUser(A, () =>
      db.query(
        "insert into profiles(id,email) values ($1,'forged@school.example')",
        [C],
      ),
    ),
    /permission denied/,
  );
  await assert.rejects(
    asUser(A, () => db.query("delete from profiles where id=$1", [B])),
    /permission denied/,
  );
});

test("nickname RPC updates only the caller and cannot alter a role or score", async () => {
  await asUser(A, async () => {
    await db.query("select update_nickname('  New_Name  ')");
    assert.deepEqual(
      (await db.query("select nickname, role, rating from profiles")).rows[0],
      { nickname: "New_Name", role: "student", rating: 1000 },
    );
    assert.equal(
      (
        await db.query<{ nickname: string }>(
          "select nickname from get_school_profile($1)",
          [B],
        )
      ).rows[0]?.nickname,
      "Student_B",
    );
  });
  for (const bad of [" ", "ab", "a".repeat(25), "<script>", "test\nname"]) {
    await assert.rejects(
      asUser(A, () => db.query("select update_nickname($1)", [bad])),
      /Invalid nickname/,
    );
  }
});

test("onboarding completes once; real name cannot be changed afterward", async () => {
  await asUser(C, async () => {
    await db.query("select ensure_profile()");
    await db.query("select complete_onboarding('  Test Person  ', '학생_01')");
    assert.deepEqual(
      (
        await db.query(
          "select real_name, nickname, onboarding_completed from profiles",
        )
      ).rows[0],
      {
        real_name: "Test Person",
        nickname: "학생_01",
        onboarding_completed: true,
      },
    );
  });
  await assert.rejects(
    asUser(A, () =>
      db.query("select complete_onboarding('Forged Name', 'Hacker')"),
    ),
    /Onboarding unavailable/,
  );
});

test("storage direct API reads, inserts, overwrites, moves, and deletes stay blocked even with a broad existing policy", async () => {
  for (const actor of [A, OUTSIDER, null]) {
    assert.equal(
      (
        await asUser(actor, () =>
          db.query(
            "select * from storage.objects where bucket_id='profile-photos'",
          ),
        )
      ).rows.length,
      0,
    );
    for (const target of [A, B]) {
      await assert.rejects(
        asUser(actor, () =>
          db.query(
            "insert into storage.objects(bucket_id,name) values ('profile-photos',$1)",
            [`${target}/attack.webp`],
          ),
        ),
        /row-level security/,
      );
      assert.equal(
        (
          await asUser(actor, () =>
            db.query(
              "update storage.objects set name='hijacked' where bucket_id='profile-photos' and name=$1 returning *",
              [`${target}/avatar.webp`],
            ),
          )
        ).rows.length,
        0,
      );
      assert.equal(
        (
          await asUser(actor, () =>
            db.query(
              "delete from storage.objects where bucket_id='profile-photos' and name=$1 returning *",
              [`${target}/avatar.webp`],
            ),
          )
        ).rows.length,
        0,
      );
    }
    await assert.rejects(
      asUser(actor, () =>
        db.query(
          "insert into storage.objects(bucket_id,name) values ('profile-photos',$1)",
          [`${A}/../${B}/avatar.webp`],
        ),
      ),
      /row-level security/,
    );
  }
  assert.equal(
    (
      await db.query(
        "select * from storage.objects where bucket_id='profile-photos'",
      )
    ).rows.length,
    3,
  );
});

test("photo attachment has no client path parameter and only updates the caller", async () => {
  await asUser(A, async () => {
    await db.query("select attach_profile_photo()");
    assert.equal(
      (
        await db.query<{ profile_image_path: string }>(
          "select profile_image_path from profiles",
        )
      ).rows[0]?.profile_image_path,
      `${A}/avatar.webp`,
    );
    assert.equal(
      (
        await db.query<{ profile_image_path: string | null }>(
          "select profile_image_path from get_school_profile($1)",
          [B],
        )
      ).rows[0]?.profile_image_path,
      null,
    );
  });
  await assert.rejects(
    asUser(OUTSIDER, () => db.query("select attach_profile_photo()")),
    /School access required/,
  );
});

test("manual admin designation persists but students cannot invoke private helpers or alter school settings", async () => {
  assert.equal(
    (
      await asUser(ADMIN, () =>
        db.query<{ role: string }>("select (ensure_profile()).role"),
      )
    ).rows[0]?.role,
    "admin",
  );
  await assert.rejects(
    asUser(A, () =>
      db.query("update private.school_settings set email_domain='evil.com'"),
    ),
    /permission denied/,
  );
  await assert.rejects(
    asUser(A, () => db.query("select private.is_school_identity($1)", [B])),
    /permission denied/,
  );
});

test("banned/deleted users and identities from unexpected providers fail closed", async () => {
  for (const mutation of [
    "update auth.users set banned_until=now()+interval '1 hour'",
    "update auth.users set deleted_at=now()",
    "update auth.users set email_confirmed_at=null",
    'update auth.users set raw_app_meta_data=\'{"provider":"email"}\'',
    "update auth.identities set provider='github'",
    "update auth.identities set identity_data='{}'",
  ]) {
    await db.exec("begin");
    try {
      await db.exec(mutation);
      await db.exec("set local role authenticated");
      await db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({
          sub: A,
          session_id: session(A),
          amr: [{ method: "oauth" }],
        }),
      ]);
      assert.equal(
        (await db.query<{ ok: boolean }>("select is_approved_student() as ok"))
          .rows[0]?.ok,
        false,
      );
      assert.equal((await db.query("select * from profiles")).rows.length, 0);
    } finally {
      await db.exec("rollback");
    }
  }
});

test("school profile discovery stops when the target leaves the approved school", async () => {
  await db.exec("begin");
  try {
    await db.query(
      "update auth.users set email='former@example.com' where id=$1",
      [B],
    );
    await db.exec("set local role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({
        sub: A,
        session_id: session(A),
        amr: [{ method: "oauth" }],
      }),
    ]);
    assert.equal(
      (await db.query("select * from get_school_profile($1)", [B])).rows.length,
      0,
    );
  } finally {
    await db.exec("rollback");
  }
});

test("database constraints reject negative statistics and invalid roles even in trusted tooling", async () => {
  for (const assignment of [
    "wins=-1",
    "losses=-1",
    "rating=-1",
    "current_streak=-1",
    "best_streak=-1",
    "role='owner'",
    `profile_image_path='${B}/avatar.webp'`,
  ]) {
    await db.exec("begin");
    try {
      await assert.rejects(
        db.query(`update profiles set ${assignment} where id=$1`, [A]),
        /check constraint/,
      );
    } finally {
      await db.exec("rollback");
    }
  }
});

test("photo upload throttle is per-account, atomic and cannot be reset by students", async () => {
  await asUser(A, async () => {
    assert.equal(
      (await db.query<{ ok: boolean }>("select claim_photo_upload() as ok"))
        .rows[0]?.ok,
      true,
    );
    assert.equal(
      (await db.query<{ ok: boolean }>("select claim_photo_upload() as ok"))
        .rows[0]?.ok,
      false,
    );
  });
  await assert.rejects(
    asUser(A, () => db.query("delete from private.photo_upload_limits")),
    /permission denied/,
  );
  await assert.rejects(
    asUser(OUTSIDER, () => db.query("select claim_photo_upload()")),
    /School access required/,
  );
});
