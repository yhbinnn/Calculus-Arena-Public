# Calculus Arena Public

Calculus Arena is a school-scoped competitive calculus practice app. It includes timed Item Battle, seasonal rankings, player progression, and administrator tools for question review, seasons, and user management.

## Quick start

Use Node.js 24 and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open [localhost:3000](http://localhost:3000). The landing page and local UI previews work without a database. See [Setup](docs/SETUP.md) for a disposable Supabase instance and [Architecture](docs/ARCHITECTURE.md) for game and authorization boundaries.

```sh
npm test
npm run lint
npm run build
npm run typecheck
npm audit
```

The repository includes the database schema, an import example, and original synthetic questions and images for practice and testing. The public source is independent of the live school deployment. Keep real student records, credentials, question authoring materials, and private exports in the systems that own them.

## Reporting a security or privacy issue

Use [private vulnerability reporting](https://github.com/yhbinnn/Calculus-Arena-Public/security/advisories/new) if it is available, or contact the repository maintainer privately. Avoid sharing accounts, school records, credentials, or private question content in public issues.

Third-party notices are in [docs/licenses](docs/licenses/) and the [Geist font license](src/app/fonts/OFL.txt).
