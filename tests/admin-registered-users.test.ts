import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  filterRegisteredUsers,
  formatUserTimestamp,
  summarizeRegisteredUsers,
  type RegisteredGoogleUser,
} from "../src/features/admin/registered-users";

const migration = (name: string) =>
  readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");

test("user directory includes Auth-only users and protects its read-only RPC", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role supabase_auth_admin;

      create schema auth;
      create table auth.users (id uuid primary key, email text, created_at timestamptz default now(),
        last_sign_in_at timestamptz, deleted_at timestamptz, banned_until timestamptz,
        email_confirmed_at timestamptz default now(), raw_app_meta_data jsonb default '{"provider":"google"}');
      create table auth.identities (id uuid default gen_random_uuid(), user_id uuid, provider text,
        provider_id text, identity_data jsonb);
      create table auth.sessions (id uuid default gen_random_uuid(), user_id uuid);
      create function auth.jwt() returns jsonb language sql stable as
        $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as
        $$ select (auth.jwt()->>'sub')::uuid $$;
      create table public.battle_matches (id uuid primary key);
    `);
    await db.exec(migration("202609260001_profiles").split("create function private.touch_profile")[0] + "commit;");
    await db.exec(`
      alter table private.school_settings add column approved_email_exceptions text[] not null default '{}';
    `);
    await db.exec(migration("20261126131353_verified_school_google_access"));
    await db.exec(migration("20261014100528_monthly_ranked_seasons").split("create function private.ranked_elo_delta")[0] + "commit;");
    await db.exec(`
      alter table public.ranked_seasons add column custom_schedule boolean not null default false,
        drop constraint ranked_seasons_id_check,
        add constraint ranked_season_id_kind check ((extract(day from id) <> 1) = custom_schedule);
      insert into auth.users(id, email, last_sign_in_at)
      select ('10000000-0000-0000-0000-00000000000'||n)::uuid, email, sign_in::timestamptz
      from (values (1,'admin@school.example','2026-11-27T15:01:00Z'),
                   (2,'seed@school.example','2026-11-27T14:59:00Z'),
                   (3,'student@school.example','2026-11-26T10:00:00Z'),
                   (4,'unverified@school.example',null),
                   (5,'other@school.example',null),
                   (6,'personal@example.test',null)) v(n,email,sign_in);
      insert into auth.identities(user_id, provider, identity_data)
      select id, case when email like 'other%' then 'email' else 'google' end,
        jsonb_build_object('email', email, 'email_verified', email not like 'unverified%', 'name', 'Auth name')
      from auth.users;
      insert into auth.sessions(user_id) select id from auth.users where email like 'admin%' or email like 'student%';
      insert into public.profiles(id,email,real_name,nickname,role,onboarding_completed)
      select id,email,'Profile name','Nick',case when email like 'admin%' then 'admin' else 'student' end,true
      from auth.users where email like 'admin%' or email like 'student%';
      insert into public.ranked_seasons(id,starts_at,ends_at,reward_policy,ranking_rules,custom_schedule)
      values ('2026-10-01','2026-10-01','2026-11-01','{}','{}',false),
        ('2026-11-27','2026-11-27','2026-12-13','{}','{"placement_matches":5}',true),
        ('2026-12-13','2026-12-13','2026-12-31','{}','{"placement_matches":5}',true);
      create or replace function private.ranked_clock() returns timestamptz language sql stable as
        $$ select '2026-11-28T01:00:00Z'::timestamptz $$;
      insert into private.ranked_players(season_id,user_id,rp,wins,matches,first_ranked_at)
      select s.id,u.id,case when s.custom_schedule then 1020 else 900 end,played,played,s.starts_at from public.ranked_seasons s
      join (values ('2026-10-01'::date, 2), ('2026-11-27'::date, 5), ('2026-12-13'::date, 1)) v(season,played)
        on season=s.id, auth.users u where u.email like 'student%';
    `);
    await db.exec(migration("20261128103248_admin_registered_google_users"));

    const setActor = async (prefix: string) => {
      await db.exec("reset role");
      await db.query(`
        select set_config('request.jwt.claims', jsonb_build_object(
          'sub', u.id, 'session_id', s.id, 'amr', '[{"method":"oauth"}]'::jsonb
        )::text, false) from auth.users u join auth.sessions s on s.user_id = u.id
        where u.email like $1
      `, [prefix + "%"]);
      await db.exec("set role authenticated");
    };

    await db.exec("set role anon");
    await assert.rejects(db.query("select public.admin_registered_google_users()"), /permission denied/);
    await setActor("student");
    await assert.rejects(db.query("select public.admin_registered_google_users()"), /Teacher administrator required/);
    await setActor("admin");
    await assert.rejects(db.query("select private.admin_registered_google_users()"), /permission denied for schema private/);
    await db.exec("begin read only");
    const result = await db.query<{ users: RegisteredGoogleUser[] }>("select public.admin_registered_google_users() as users");
    await db.exec("commit");

    const users = result.rows[0]!.users;
    assert.equal(users.length, 5);
    assert.equal(users[0]?.real_name, "Profile name");
    const seed = users.find(user => user.verified_school_email === "seed@school.example");
    assert.equal(seed?.real_name, "Auth name");
    assert.equal(seed?.nickname, null);
    assert.equal(seed?.onboarding_completed, false);
    assert.equal(seed?.ranked_matches, 0);
    assert.equal(seed?.elo, null);
    assert.equal(users.filter(user => user.verified_school_email === null).length, 2);
    const ranked = users.find(user => user.verified_school_email === "student@school.example");
    assert.equal(ranked?.ranked_matches, 8);
    assert.equal(ranked?.elo, 1020);
    assert.equal(ranked?.placed, true);
    assert.equal("email" in (seed ?? {}), false);
    assert.equal("identity_data" in (seed ?? {}), false);

    await db.exec("reset role; delete from auth.sessions where user_id = auth.uid(); set role authenticated");
    await assert.rejects(db.query("select public.admin_registered_google_users()"), /School session required/);
  } finally {
    await db.close();
  }
});

test("search and sign-in sorting handle missing values and KST midnight", () => {
  const seed = {
    real_name: "한글 이름",
    nickname: null,
    verified_school_email: null,
    registered_at: "2026-11-27T10:00:00Z",
    onboarding_completed: false,
    ranked_matches: 0,
    elo: null,
    placed: false,
  };
  const users = [
    { ...seed, id: "none", last_sign_in_at: null },
    { ...seed, id: "newer", nickname: "Sigma", last_sign_in_at: "2026-11-27T15:00:00Z", ranked_matches: 3 },
    { ...seed, id: "older", verified_school_email: "student@school.example", last_sign_in_at: "2026-11-27T14:59:59Z" },
  ];
  const asOf = "2026-11-27T15:00:01Z";
  assert.equal(formatUserTimestamp(asOf), "2026-11-28 00:00");
  assert.deepEqual(summarizeRegisteredUsers(users, asOf), { total: 3, signedInToday: 1, playedRanked: 1 });
  assert.deepEqual(filterRegisteredUsers(users, "", true).map(user => user.id), ["newer", "older", "none"]);
  assert.deepEqual(filterRegisteredUsers(users, "", false).map(user => user.id), ["older", "newer", "none"]);
  assert.deepEqual(filterRegisteredUsers(users, " SIGMA ", true).map(user => user.id), ["newer"]);
  assert.deepEqual(filterRegisteredUsers(users, "school.example", true).map(user => user.id), ["older"]);
  assert.equal(filterRegisteredUsers(users, seed.real_name.normalize("NFD"), true).length, 3);
});
