import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { schoolGoogleRequired } from "../src/features/auth/access-message";
import { A, B, C, OUT, sessionId, setupBattleDb } from "./helpers/battle-db";

const db = new PGlite();
const adminEmail = "arena-owner@external.example";
const schoolEmail = "student@school.example";
const migration = "20261126131353_verified_school_google_access.sql";
const loadMigration = (file: string) =>
  readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");

async function value<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
}

type Role = "authenticated" | "anon" | "supabase_auth_admin" | "service_role";
async function asRole<T>(role: Role, run: () => Promise<T>, claims?: object) {
  await db.exec("savepoint school_auth");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims ?? {})]);
    await db.exec(`set local role ${role}`);
    const result = await run();
    await db.exec("rollback to school_auth; release school_auth");
    return result;
  } catch (error) {
    await db.exec("rollback to school_auth; release school_auth");
    throw error;
  }
}

const asStudent = <T>(user: string, run: () => Promise<T>, overrides: object = {}) =>
  asRole("authenticated", run, {
    sub: user,
    session_id: sessionId(user),
    amr: [{ method: "oauth" }],
    ...overrides,
  });
const canAccess = (user: string, overrides?: object) =>
  asStudent(user, () => value<boolean>("select is_approved_student() as value"), overrides);

async function setIdentity(user: string, email: string, verified: boolean | string = true) {
  await db.query("update auth.users set email=$2 where id=$1", [user, email]);
  await db.query(`update auth.identities
    set identity_data=jsonb_build_object('email',$2::text,'email_verified',$3::jsonb,'sub',provider_id)
    where user_id=$1 and provider='google'`, [user, email, JSON.stringify(verified)]);
}

function signupEvent(email: string, provider = "google", metadata: Record<string, unknown> = {}) {
  return {
    metadata: { name: "before-user-created" },
    user: {
      // Before creation, Supabase Auth has the OAuth claims and has not
      // inserted or confirmed the new user or added the identity row yet.
      email: email.toLowerCase(),
      app_metadata: { provider, providers: [provider] },
      user_metadata: { email, email_verified: true, sub: "fixture-google-subject", ...metadata },
      identities: [],
    },
  };
}

const hook = (event: object, as: Role = "supabase_auth_admin") =>
  asRole(as, () => value("select public.before_verified_school_google_signup($1) as value", [JSON.stringify(event)]));
const rejected = { error: { http_code: 403, message: schoolGoogleRequired } };

before(async () => {
  await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true, true, true);
  for (const file of [
    "20261124142105_ranked_competitive_integrity.sql",
    "20261124144623_ranked_season_attribution.sql",
    "20261124150111_ranked_achievement_collection.sql",
    "20261124160719_lifetime_levels_season_rewards.sql",
    "20261124221113_final_release_availability.sql",
    "20261124225514_ranked_tier_achievement_thresholds.sql",
    "20261126125230_official_ranked_season.sql",
  ]) await db.exec(await loadMigration(file));
  await db.exec(`
    create role supabase_auth_admin;
    alter table auth.identities add column provider_id text;
    update auth.identities set provider_id = 'google-' || user_id::text;
  `);
  await db.query("update profiles set role='admin',email=$2 where id=$1", [C, adminEmail]);
  await setIdentity(C, adminEmail);

  const sql = await loadMigration(migration);
  await assert.rejects(db.exec(sql), /Configure the existing verified external administrator/);
  await db.exec("rollback");
  await db.query("update private.school_settings set approved_email_exceptions=array[$1::text]", [adminEmail]);
  await db.exec(sql);
  await db.exec(await loadMigration("20261128112720_restrict_student_profile_real_names.sql"));
});
after(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

test("the Auth hook permits verified Google school registration before an identity row exists", async () => {
  assert.deepEqual(await hook(signupEvent(schoolEmail)), {});
  assert.deepEqual(await hook(signupEvent("Student@SchOol.ExaMple")), {});
  assert.deepEqual(await hook(signupEvent("student+math@school.example")), {});
});

test("the Auth hook rejects external, deceptive, malformed and duplicate administrator signup addresses", async () => {
  for (const address of [
    "student@gmail.example",
    "student@school.example.evil.example",
    "student@evilschool.example",
    "student@class.school.example",
    "student@schoolXexample",
    "school.example@evil.example",
    "student@evil.example@school.example",
    "student@school.example.",
    "student@school.example\n",
    " student@school.example",
    adminEmail,
  ]) assert.deepEqual(await hook(signupEvent(address)), rejected, JSON.stringify(address));
});

test("the Auth hook ignores client provider claims and requires actual boolean Google verification", async () => {
  assert.deepEqual(await hook(signupEvent(schoolEmail, "email", {
    provider: "google", role: "admin", email_verified: true,
  })), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "github")), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "google", { email_verified: "true" })), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "google", { email_verified: false })), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "google", { email_verified: undefined })), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "google", { sub: "" })), rejected);
  assert.deepEqual(await hook(signupEvent(schoolEmail, "google", { email: "other@school.example" })), rejected);
  assert.deepEqual(await hook({}), rejected);
  for (const role of ["anon", "authenticated", "service_role"] as const)
    await assert.rejects(hook(signupEvent(schoolEmail), role), /permission denied/);
});

test("school Google users retain onboarding and need a live OAuth session", async () => {
  const newcomer = "55555555-5555-4555-8555-555555555555";
  await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
    values($1,$2,now(),'{"provider":"google"}')`, [newcomer, schoolEmail]);
  await db.query(`insert into auth.identities(user_id,provider,provider_id,identity_data)
    values($1,'google','newcomer-sub',$2)`,
    [newcomer, JSON.stringify({ email: schoolEmail, email_verified: true, name: "Fixture Newcomer" })]);
  await db.query("insert into auth.sessions values($1,$2)", [sessionId(newcomer), newcomer]);
  await asStudent(newcomer, async () => {
    assert.equal(await value("select is_approved_student() as value"), true);
    assert.equal(await value("select onboarding_completed as value from ensure_profile()"), false);
    assert.equal(await value("select onboarding_completed as value from complete_onboarding('Fixture Newcomer','Calculus_New')"), true);
  });
  assert.equal(await canAccess(A), true);
  assert.equal(await canAccess(A, { amr: [{ method: "password" }] }), false);
  assert.equal(await canAccess(A, { session_id: sessionId(B) }), false);
});

test("an existing external session is denied by RLS and gameplay RPCs even with forged metadata", async () => {
  const fake = { email: schoolEmail, email_verified: true, role: "admin", provider: "google" };
  await db.query("update auth.users set raw_user_meta_data=$2 where id=$1", [OUT, JSON.stringify(fake)]);
  const match = await value<string>(`insert into arena_time_matches(mode,duration_seconds)
    values('items',210) returning id as value`);
  await db.query("insert into private.arena_time_decks values($1,'{}','{}')", [match]);
  await db.query("insert into arena_time_players(match_id,user_id,slot) values($1,$2,1)", [match, OUT]);
  await asStudent(OUT, async () => {
    assert.equal(await value("select is_approved_student() as value"), false);
    assert.equal(await value("select count(*)::int as value from profiles where id=$1", [OUT]), 0);
    assert.equal(await value("select count(*)::int as value from arena_time_matches where id=$1", [match]), 0);
    assert.equal(await value("select count(*)::int as value from get_school_profile_page($1)", [A]), 0);
  }, { user_metadata: fake });
  await assert.rejects(asStudent(OUT, () => db.query("select ensure_profile()")), { code: "42501" });
  await assert.rejects(asStudent(OUT, () => db.query("select ranked_board()")), { code: "42501" });
  await assert.rejects(
    asRole("service_role", () => db.query("select arena_time_request($1,'restore','{}')", [OUT])),
    { code: "42501" },
  );
  assert.equal(await value("select count(*)::int as value from auth.sessions where user_id=$1", [OUT]), 1);
});

test("peer profile names require an approved, onboarded owner or administrator", async () => {
  const profileName = (viewer: string, target: string) => asStudent(viewer, () =>
    value("select coalesce(jsonb_agg(p.real_name),'[]') as value from get_school_profile_page($1) p", [target]));
  assert.deepEqual(await profileName(A, B), [null]);
  assert.deepEqual(await profileName(B, B), ["Test Student"]);
  assert.deepEqual(await profileName(C, B), ["Test Student"]);
  assert.deepEqual(await profileName(A, C), [null]);
  assert.deepEqual(await profileName(A, OUT), []);
  await assert.rejects(asRole("anon", () => db.query("select get_school_profile_page($1)", [B])), /permission denied/);
  await assert.rejects(asRole("service_role", () => db.query("select get_school_profile_page($1)", [B])), /permission denied/);
  await db.query("update profiles set onboarding_completed=false where id=$1", [A]);
  assert.deepEqual(await profileName(A, B), []);
  assert.deepEqual(await profileName(B, A), []);
});

test("runtime authorization also rejects deceptive domains, unverified identities and linked alternative sign-ins", async () => {
  for (const address of [
    "student@school.example.evil.example",
    "student@evilschool.example",
    "student@evil.example@school.example",
    "student@class.school.example",
  ]) {
    await setIdentity(A, address);
    assert.equal(await canAccess(A), false, address);
  }
  await setIdentity(A, schoolEmail, "true");
  assert.equal(await canAccess(A), false);
  await setIdentity(A, schoolEmail, false);
  assert.equal(await canAccess(A), false);
  await setIdentity(A, schoolEmail);
  assert.equal(await canAccess(A), true);
  await db.query("insert into auth.identities(user_id,provider,provider_id) values($1,'github','other-id')", [A]);
  assert.equal(await canAccess(A), false);
});

test("only the existing pinned Google identity keeps its administrator exception and season privileges", async () => {
  assert.equal(await canAccess(C), true);
  assert.equal(await asStudent(C, () => value("select role as value from ensure_profile()")), "admin");
  await asStudent(C, () => db.query("select ranked_admin_board()"));
  assert.equal(await value("select count(*)::int as value from private.school_settings where administrator_user_id=$1", [C]), 1);
  await setIdentity(OUT, adminEmail);
  await db.query("update profiles set role='admin' where id=$1", [OUT]);
  assert.equal(await canAccess(OUT), false);

  await db.query("update auth.identities set provider_id='replacement-google-subject' where user_id=$1", [C]);
  assert.equal(await canAccess(C), false);
  await db.query("update auth.identities set provider_id='google-' || user_id::text where user_id=$1", [C]);
  await setIdentity(C, adminEmail, false);
  assert.equal(await canAccess(C), false);
  await setIdentity(C, adminEmail);
  await db.query("update profiles set role='student' where id=$1", [C]);
  assert.equal(await canAccess(C), false);
});
