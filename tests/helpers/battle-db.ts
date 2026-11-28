import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
export const A = "11111111-1111-4111-8111-111111111111";
export const B = "22222222-2222-4222-8222-222222222222";
export const C = "33333333-3333-4333-8333-333333333333";
export const OUT = "44444444-4444-4444-8444-444444444444";
export const sessionId = (id: string) => `aaaaaaaa${id.slice(8)}`;

export async function setupBattleDb(
  db: PGlite,
  withMechanics = true,
  withSeasons = true,
  beforeMigration?: (db: PGlite, file: string) => Promise<void>,
  // Historical regression suites intentionally exercise the archived Classic engine.
  // Current unified suites opt in and verify the complete migration chain.
  withUnified = false,
  // Older regression suites retain the exact engine version they exercise.
  withScoringV2 = false,
  withUnitScope = false,
  withFixedItems = false,
  withItemBalance = false,
  withStartingItems = false,
  withAttackReliability = false,
  withRetiredFreeze = false,
  withPublicGoogle = false,
  withAutomaticShield = false,
  withAnswerStreak = false,
  withImageBank = false,
) {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
    create schema auth;create schema storage;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
    create table auth.identities(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users,provider text,identity_data jsonb);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth,public,storage to anon,authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,unique(bucket_id,name));
    alter table storage.objects enable row level security;
  `);
  for (const file of (
    await readdir(new URL("../../supabase/migrations/", import.meta.url))
  )
    .sort()
    .filter(
      (file) =>
        file.endsWith(".sql") &&
        !file.endsWith("_restrict_student_profile_real_names.sql") &&
        !file.endsWith("_admin_registered_google_users.sql") &&
        !file.endsWith("_admin_standings_verified_school_email.sql") &&
        !file.endsWith("_verified_school_google_access.sql") &&
        !file.endsWith("_official_ranked_season.sql") &&
        !file.endsWith("_official_ranked_season_cron.sql") &&
        !file.endsWith("_lifetime_levels_season_rewards.sql") &&
        !file.endsWith("_ranked_achievement_collection.sql") &&
        !file.endsWith("_ranked_season_attribution.sql") &&
        !file.endsWith("_ranked_competitive_integrity.sql") &&
        !file.endsWith("_final_release_availability.sql") &&
        !file.endsWith("_ranked_tier_achievement_thresholds.sql") &&
        (!file.endsWith("_image_question_bank.sql") || withImageBank) &&
        (!file.endsWith("_answer_streak_multiplier.sql") || withAnswerStreak) &&
        (!file.endsWith("_automatic_shield_attack_sync.sql") || withAutomaticShield) &&
        (!file.endsWith("_retire_freeze.sql") || withRetiredFreeze) &&
        (!file.endsWith("_public_google_registration.sql") || withPublicGoogle) &&
        (!file.endsWith("_attack_item_reliability.sql") || withAttackReliability) &&
        (!file.endsWith("_two_slot_starting_items.sql") || withStartingItems) &&
        (!file.endsWith("_item_balance_v2.sql") || withItemBalance) &&
        (!file.endsWith("_fixed_item_ranked_battles.sql") || (withUnified && withScoringV2 && withUnitScope && withFixedItems)) &&
        (!file.endsWith("_unit_selectable_ranked_battles.sql") || (withUnified && withScoringV2 && withUnitScope)) &&
        (!file.endsWith("_difficulty_scoring_v2.sql") || (withUnified && withScoringV2)) &&
        (!file.endsWith("_versioned_question_bank.sql") || (withMechanics && withSeasons)) &&
        (!file.endsWith("_unified_ranked_battles.sql") || withUnified) &&
        (!file.endsWith("_ranked_pair_daily_ten.sql") || withUnified) &&
        (!file.endsWith("_monthly_ranked_seasons.sql") ||
          (withMechanics && withSeasons)) &&
        (withMechanics || !file.endsWith("_battle_game_mechanics.sql")) &&
        (!file.endsWith("_time_attack_items.sql") ||
          (withMechanics && withSeasons)) &&
        (!file.endsWith("_gameplay_response_penalty.sql") ||
          (withMechanics && withSeasons)) &&
        (!file.endsWith("_item_battle_reflect_feedback.sql") ||
          (withMechanics && withSeasons)),
    )) {
    await beforeMigration?.(db, file);
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
    if (file.endsWith("_time_attack_items.sql")) {
      await db.exec(await readFile(new URL("../../supabase/seed.sql", import.meta.url), "utf8"));
    }
  }
  for (const [index, id] of [A, B, C, OUT].entries()) {
    const email = `fixture${index}@${id === OUT ? "example.com" : "school.example"}`;
    await db.query(
      "insert into auth.users values($1,$2,now(),null,null,'{\"provider\":\"google\"}','{}')",
      [id, email],
    );
    await db.query(
      "insert into auth.identities(user_id,provider,identity_data) values($1,'google',$2)",
      [id, JSON.stringify({ email, email_verified: true })],
    );
    await db.query("insert into auth.sessions values($1,$2)", [
      sessionId(id),
      id,
    ]);
    await db.query(
      "insert into profiles(id,email,real_name,nickname,onboarding_completed) values($1,$2,'Test Student',$3,true)",
      [id, email, `Fixture_${index}`],
    );
  }
}
