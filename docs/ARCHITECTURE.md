# Architecture

## Application

Next.js App Router renders the landing page, lobby, profiles, rankings, and administration. Server routes validate sessions and accept narrowly defined command payloads. React renders the battle state returned by the server.

- `src/app/` defines pages, web authentication, and HTTP APIs.
- `src/features/time-attack/` defines ranked Item Battle requests, client state, and presentation rules.
- `src/features/battle/` includes legacy battle adapters and rendering contracts used by replay and compatibility paths.
- `src/features/seasons/` and `src/features/progression/` present ranking, XP, and achievements.
- `src/features/question-bank/` validates bank records and the assets used by imported questions.

## Gameplay and data

Postgres owns game state, clocks, grading, score, item inventory, match settlement, rating changes, and progression. Active questions use opaque choice IDs that are resolved in the database. The server returns only the question data and feedback appropriate to the match state. Season timestamps and the administrator directory use Asia/Seoul time for display.

Supabase Auth validates a Google session against the configured school domain. Row-level security scopes profile and match records to authorized viewers. Ordinary players see nickname-based standings and eligible peer profile information. Real names and verified school email addresses are limited to their relevant account and administrator surfaces. The roster endpoint checks the administrator’s role in both the web server and the database.

The question bank and grading data live in private database tables. Admin-only functions import, validate, and publish questions. The app proxy checks school access for question image URLs and disables the public image optimization path for those assets. Question image access is school-wide for approved, onboarded users.

## Development data

`supabase/migrations/` contains the schema, policies, and database functions. `supabase/seed.sql` loads synthetic practice questions in its own ID namespace. Tests exercise authorization, race-sensitive commands and game behavior with separately created fixtures. Legacy standalone image samples and the import example are original synthetic material.
