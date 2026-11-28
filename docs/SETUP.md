# Local setup

## UI and tests

Install Node.js 24, run `npm ci`, and start `npm run dev`. Create `.env.local` from `.env.example` when testing authentication or server flows. These development previews use built-in synthetic fixtures and work without Supabase.

- `/dev/lobby-preview` for lobby, stats, and profile components
- `/dev/time-attack-preview` for Item Battle
- `/dev/season-preview` for the ranked season UI

`npm test` runs the TypeScript suite, including embedded Postgres integration tests with synthetic identities. Build before running `npm run typecheck` on a fresh checkout so Next.js generates its route types.

## Disposable Supabase project

Use a local Supabase CLI v3 stack with Docker, or a new isolated development project. Run `supabase start` from the repo root for the local stack. The checked-in migrations provision app objects in the Supabase Auth, Storage, and Postgres environment. The local seed loads synthetic questions. `supabase db reset --local` recreates the disposable database and reloads the seed.

| Environment variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | API URL of the development project |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key with the `sb_publishable_` prefix |
| `SUPABASE_SECRET_KEY` | Server-only Supabase secret with the `sb_secret_` prefix for game commands and photo storage |
| `SITE_URL` | Exact app origin used for callbacks and authenticated POST requests |
| `LEGAL_CONTACT_EMAIL` | Optional operator contact displayed on the privacy and terms pages |
| `CLASSIC_BATTLE_ANSWER_KEY_JSON` | Optional server-only answer map for the legacy standalone grading helper |

### Google sign-in and administrator tools

1. Choose a school or test organization that you control. Set `private.school_settings.email_domain` in your development database as its owner. The shipped value, `school.example`, is reserved for examples and synthetic tests.
2. Enable Google in Supabase Auth. Configure `public.before_verified_school_google_signup` as the Before User Created hook and allow the app’s `/auth/callback` for the configured `SITE_URL`. Put the Google OAuth credentials only in your Supabase provider settings or local secret configuration.
3. Sign in with a verified Google account from the configured domain and complete onboarding. As database owner, set that test profile’s role to `admin` to test the administrator routes. The administrator routes and database functions check the stored role and verified session.
4. In the empty disposable database, activate the ranked test engine as database owner. Run this once before creating a test season. This command resets the selected test season, so it belongs only in a throwaway environment.

   ```sql
   select private.activate_unified_ranked_test(
     private.ranked_month(now()), 'RESET CURRENT TEST SEASON TO ZERO'
   );
   ```

5. Schedule a test season from the administrator view. Ranked matchmaking opens during its scheduled window and uses the published question pool.

The synthetic seed is ready for local practice. For the question review workflow, import [the example](../data/question-bank/example.json) as a draft and then validate it before publishing. Import and publication use the administrator’s session. Use original or licensed material in deployments you operate.

See [Supabase’s local development guide](https://supabase.com/docs/guides/local-development) for starting the stack and configuring Auth.
