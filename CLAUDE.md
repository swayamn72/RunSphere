# CLAUDE.md — RunSphere

Guidance for Claude Code in this repository. Verified against the code on 2026-11-21 (commit `2a93032`).
Deeper references: `PROJECT_ARCHITECTURE.md`, `IMPLEMENTATION_STATUS.md`, `BUGS_AND_RISKS.md`,
`IMPLEMENTATION_ROADMAP.md` (✅ done / 🟡 partial / unmarked = open; start here to pick work). **Trust the code over `docs/`**: several docs are stale (see
PROJECT_ARCHITECTURE.md §9). The [TURFR mobile handoff](docs/plans/turfr-ui-rebrand.md) records the approved design, preview setup, and open device checks.
The [frontend reconstruction plan](docs/plans/frontend-reconstruction.md) is the live design-system spec and checklist.

## What this is

A running-only (no walk or hike), Android-first Expo app for Mumbai, with a Fastify API, a polling
worker, PostgreSQL 18 + PostGIS, an optional Python ML service, and a Vite admin console. The core loop
is: record a run offline (SQLCipher) → chunked checksummed upload → worker validates and privacy-trims
→ derived activity → social and game features, with **Turf** H3 territory claims as the headline.

## Layout

- `apps/mobile`: Expo 57 / RN 0.86. Entry `App.tsx`; code in `src/`. Screens in `src/screens/*.tsx`
  with pure logic in `*-model.ts`. `.native.ts` holds platform implementations.
- `apps/admin`: Vite + React staff console (`src/shell.tsx`, `src/api.ts`, `src/areas.ts`).
- `packages/application`: server-only activity, progression, achievements, quests, imports and wearable operations shared by API/worker.
- `services/api`: Fastify. `src/app.ts` registers `*-routes.ts` modules; `src/server.ts` prepares the schema, then listens.
- `services/worker`: `src/worker.ts` main loop (`runWorker`), with one job per file.
- `services/ml`: Python FastAPI (`anticheat/server.py`, `recommend/server.py`). Not part of the pnpm workspace.
- `packages/contracts` (TypeBox schemas), `packages/domain` (pure logic), `packages/db` (pg, migrate,
  withTransaction), `packages/config`, `packages/observability`, `packages/ui` (tokens).
- `infra/postgres/migrations/NNN_name.sql`: forward-only SQL migrations, applied by
  `packages/db migrate()`. Local dev migrates on boot; with `NODE_ENV=production` services only
  check and refuse to start on pending migrations (run `migrate-cli` first, M4.2).
  `infra/compose.yaml` runs local PostGIS.

## Commands

```sh
pnpm install --frozen-lockfile
pnpm typecheck                 # all packages (passes)
pnpm lint                      # passes; keep it at 0 errors
pnpm test                      # unit tests; PostGIS suites skip without the gate
pnpm build
pnpm format:check              # noisy on a CRLF Windows checkout; use the line below there
npx prettier --check --end-of-line auto .   # what CI's format check sees

# single package / single file
pnpm --filter @runsphere/api test
pnpm --filter @runsphere/application exec vitest run src/activity.test.ts
pnpm --filter @runsphere/mobile exec vitest run src/api-client.test.ts

# local database + integration tests
make infra-up                                  # needs .env with POSTGRES_PASSWORD (Make + Docker)
# Use a separate test database, never the dev one (tests create and delete accounts/claims):
#   docker exec runsphere-postgres-1 psql -U <user> -d postgres -c "CREATE DATABASE runsphere_test"
#   then CREATE EXTENSION postgis, pgcrypto, "uuid-ossp" in runsphere_test
DATABASE_URL=postgresql://<user>:<pw>@127.0.0.1:<port>/runsphere_test RUN_POSTGIS_INTEGRATION=1 \
  sh -c 'pnpm build && pnpm migrate && pnpm turbo run test --concurrency=1'   # serial, as CI
# Don't source the root .env into a test shell without unsetting EXPO_PUBLIC_* if you touch
# mobile env-dependent tests.

# run services
pnpm dev:api                                   # tsx watch, loads ../../.env, port 3001
pnpm --filter @runsphere/worker dev            # WORKER_ONCE=true for one sweep
pnpm dev:admin
pnpm dev:mobile                                # Expo; app config in apps/mobile/app.config.ts
pnpm --filter @runsphere/mobile android:assemble:debug

# static checks used by CI
pnpm verify:migrations
pnpm verify:maplibre
```

Mobile `pnpm test` also runs `src/verify-android-permissions.mjs`, which fails on Windows when a debug
APK exists and `aapt` isn't on PATH. Run `vitest run` directly to test only the JS.

## Conventions

- **The server is authoritative** for validation, distance, privacy trimming, XP, claims and awards.
  Never compute rewards on the client.
- **No raw coordinates in logs, analytics, fixtures or issues.** Pino redaction lives in
  `packages/config` (`pinoRedactionPaths`).
- API route pattern: `if (!database) return reply.code(503)…` → `const accountId = requireAccount(request, reply, authSecret); if (!accountId) return;`
  → parameterised SQL. Validate bodies and responses with TypeBox schemas from `@runsphere/contracts`.
  Add new schemas there, not inline.
- Multi-statement writes go through `withTransaction` from `@runsphere/db`.
- Async side effects go through `outbox_events` (claimed with `FOR UPDATE SKIP LOCKED`, `attempts`,
  `failed_at`) and are processed by the worker. Make consumers idempotent (dedupe keys or `ON CONFLICT`).
- Migrations: add a new `infra/postgres/migrations/NNN_*.sql` with a prefix above the highest existing migration on the target branch (`089` is the latest, so next is `090`; `086` belongs to the unmerged `feat/ml-service`). Reconcile unmerged branches before choosing the prefix. Never edit an applied
  migration. Use `IF NOT EXISTS`; there are no down-migrations, so document rollback in the file header.
  Run `pnpm verify:migrations`.
- Domain logic belongs in `packages/domain` (pure, unit-tested). Only `h3-indexer.ts` may import `h3-js`.
  Mobile stubs `h3-js` (`src/shims/h3-js.js`), so never call H3 from mobile code.
- Mobile: keep logic in `*-model.ts` with unit tests. Screens take `api: MobileApiClient` as a prop. If
  you add a `.native.ts` module that is also imported by bare name, register it in
  `metro.config.js` `FORCE_PLAIN_TS`.
- Navigation: tabs and the landing tab are defined once in `apps/mobile/src/navigation/types.ts`:
  `Home, Run, Social, Profile`, landing **`Home`**. Run opens the street map and includes Turf (ADR-0024).
- Account deletion follows ADR-0012: password-verified, all sessions revoked, erased within minutes,
  no grace period. Web path at `/account/delete`. Don't reintroduce a waiting period or a
  sign-in-cancels flow without a new ADR.
- Running only: `movement_type = 'run'` is enforced by DB CHECK and contracts.
- Time: weekly periods are Asia/Kolkata (ADR-0006). Turf seasons are calendar months
  (`season_month` `YYYY-MM`).
- Tests sit beside source as `*.test.ts(x)`. PostGIS suites use `describePostgis` and are gated by
  `RUN_POSTGIS_INTEGRATION` (`packages/db`). CI fails if the gate is closed.
- User-facing copy follows `docs/voice.md` (short, second person, runner words, no system jargon,
  never shaming pace). Check new strings against its checklist.
- Formatting: Prettier (`prettier.config.mjs`). LF line endings (`.gitattributes`).
- Comments in this codebase are long and cite docs and ADRs. Match the surrounding style, but keep new
  comments to the _why_.

## Environment

- Root `.env` (see `.env.example`) is read by the API and worker dev scripts (`--env-file-if-exists=../../.env`).
- Required outside tests: `AUTH_TOKEN_SECRET` (≥32 chars), and `DATABASE_URL` or `POSTGRES_*`.
- Optional and gated (unset means a logged no-op): `FCM_*`, `EMAIL_*` + `APP_BASE_URL`, `ML_SCORER_*`,
  `ML_TRAINER_*`, `METRICS_COLLECTOR_TOKEN`, `STAFF_REVIEW_ACCOUNT_IDS`, `MIGRATE_ON_BOOT`.
- Mobile: `apps/mobile/.env` → `EXPO_PUBLIC_API_BASE_URL` (HTTPS outside local dev),
  `EXPO_PUBLIC_MAP_STYLE_URL|ORIGINS|ATTRIBUTION`, `EXPO_PUBLIC_SYNTHETIC_LOCATION` (dev only).
  iOS (`ios`, `ios:release`, `start:ios`) uses the **deployed** API from untracked
  `apps/mobile/.env.remote` (rules in `src/remote-env-model.ts`: HTTPS only, fake data forced off).
  `ios:local`, Android and `expo start` use the local API.

## Where shared rules live (read these before adding similar code)

- **Rate limits:** `services/api/src/rate-limit.ts`, registered in `app.ts`. Off under `NODE_ENV=test`
  (`buildApp({ rateLimits: true })` to test it).
- **Achievements:** `packages/application/src/achievement-core.ts` (`syncAchievements`), shared by the sync route
  and the worker (`processNextActivity` calls it after each run). Exported as `@runsphere/application/achievements`; API exports remain compatibility adapters.
- **Progression and week close:** `packages/application/src/progression-core.ts` (`@runsphere/application/progression`),
  run by the worker job `progression_week_close`.
- **Claims:** `territory-claim-routes.ts`: one claim per run (migration 048), per-run and per-tile
  advisory locks (`claimLockKeys` in `packages/domain`), and the Ghost Race hourly limit.
- **Mobile copy:** `docs/voice.md`. `apps/mobile/src/voice-copy.test.ts` fails on banned system words
  (server, configured, validated, eligible, …) in any screen string. Show errors with
  `failureMessage(error, fallback)` from `src/failure-copy.ts`, never `error.message` (a test enforces this).
  Rho's lines live in `src/rho-coach.ts` (tone test included).
- **Colours:** core tokens in `packages/ui`; the Turf map/HUD palette in
  `apps/mobile/src/theme/game-world.ts`. `theme.test.ts` fails on any hex literal elsewhere and checks
  AA contrast.
- **Design system (in progress, ADR-0016):** dark is the default in the mobile app (ADR-0026) and light in the admin; the other stays optional
  (Light / Dark / Match device). Maps and the live run follow the theme (ADR-0017): map colours come
  from `useGameWorld()` / `gameWorldFor(scheme, theme)`, never `gameWorld` directly in a screen. The mobile accent follows
  the runner's colour theme (`theme/colour-themes.ts`: Grape by default, or Lime, Ocean, Mint, Sunset, Gold;
  ADR-0026), so never assume lime: `brand.lime` holds the current accent. It is a fill for yours and selected,
  never text on light (use `text.accent`). A component gets glass colours only when it renders inside
  `GlassScreen`, `GlowPanel` or `SurfaceScope glass`; maps and sheets stay solid. The admin keeps TURFR lime.
  The typeface is Inter, weights
  400–700 only, with tabular figures for numbers. Spec, phase status and checklists:
  `docs/plans/frontend-reconstruction.md`. Admin colours come from `@runsphere/ui` via CSS variables
  (`toCssVariables`), never hex in `apps/admin/src`. Don't add Tailwind/shadcn (the admin may use unstyled Radix primitives for menus, ADR-0016 amendment). Mobile: import `Text`/`TextInput` from `src/components/Text`, never `react-native` (that is how Inter is applied); use only the four weights and the font sizes in `typeScale` (`theme/design-scale.test.ts` enforces it); read colours from roles (`text.accent`, `background.surface`), never `appPalette`.
- **Icons:** open-source Lucide SVGs live in `apps/mobile/assets/icons/lucide` (ISC); draw them with
  `components/Icon`, and regenerate `lucide-icons.ts` with `scripts/generate-icons.mjs` (a test checks).
- **Admin areas:** `apps/admin/src/areas.ts` gates each area with the API's own role predicates; new
  areas get their own component file (e.g. `turf-area.tsx`) with a `renderToStaticMarkup` test.
- **Held back for v1:** `apps/mobile/src/launch-features.ts`. Clubs are off (`CLUBS_ENABLED`): hidden
  on every screen, but the code and API stay. Gate new club UI on it.
- **Wearables (ADR-0020, on `main`):** gated by
  `WEARABLES_ENABLED` (app flag in `launch-features.ts`, API env var; the import route doesn't exist
  while off). From app 0.2.1 the app flag is on for Health Connect, "Watches and
  devices" and Polar only (`WATCH_BRANDS`); the Bluetooth strap was removed (2026-12-27)
  and file import has no entry point. Rules per source live in `packages/domain/src/run-source.ts`; file readers live in
  `packages/application/src/run-import/`, and `POST /v1/activities/import` stays in
  `services/api/src/run-import/` (both server-only, never in `packages/domain`). Imported runs go through the normal worker. Health Connect runs are sent
  through the normal `POST /v1/activities` with `source: 'health_connect'` (also gated); the app
  reads them via `src/health-connect.native.ts` (`react-native-health-connect`, pinned at 4.1.3)
  and sends them from `src/health-connect-sync.ts` (per-account state, cleared through
  `src/account-on-phone.ts` on log out). Mobile code may import only **types** from
  `@runsphere/contracts`: a value import pulls TypeBox into the bundle and the app fails at
  startup (`src/contracts-imports.test.ts` enforces it; shared constants go in `packages/domain`).
  The app needs Android 8.0 (minSdk 26) and declares Health Connect permissions, so a Play
  release depends on the Health Connect declaration (`docs/play-store-submission.md`). Next step and status:
  [`docs/plans/wearables.md`](docs/plans/wearables.md) "Start here" (then "Pick up here" for
  detail). The owner approves each step before it starts. Railway production
  deploys from `main` (since 2026-12-15), so a push there is a release.

## Local pitfalls (Windows checkout)

- Working-tree files are CRLF. `prettier --write <dir>` rewrites line endings of untouched files: stage
  only real changes (`git add $(git diff --ignore-cr-at-eol --name-only)`) and `git checkout` the rest.
- Bash heredocs piped to `node -` lose backslashes, which breaks regexes. Write scripts to a file first.
- PostGIS tests need Docker Desktop running and container `runsphere-postgres-1` started.
- Integration test helpers: give each registration its own `remoteAddress`, or the register rate
  limit answers 429. The root `test:integration` script runs the DB suite and discovers API
  and worker files ending in `integration.test.ts` by name.
- The full serial suite takes about 10 minutes; run single files while iterating.

## Guardrails for agents

- Do not commit `.env`, `google-services.json`, or the untracked `.npmrc` (it's Windows-specific).
  Staff accounts are provisioned with `pnpm seed:admin` using `SEED_ADMIN_*` env vars. Never
  hardcode credentials or personal addresses in scripts.
- Run PostGIS integration tests against a **separate** database (e.g. `runsphere_test` in the same
  container), not your dev database: they create and delete accounts and claims.
- `apps/mobile/android` is committed and **hand-edited**. `expo prebuild` wipes four deliberate edits
  (see `apps/mobile/DEVELOPMENT.md`). Don't run prebuild without reapplying them.
- The H3 cell-season engine is intentionally off (`TERRITORY_CAPTURE_ENABLED = false`). Don't enable it
  without the gates in `docs/release-plan.md`.
- ML is advisory only. It must never refuse a run or claim; only `run-integrity.ts` can. It is
  **deferred at launch** (ADR-0013): keep `ML_SCORER_URL`/`ML_TRAINER_URL` unset and don't spend
  effort on `services/ml` unless asked.
- Before changing product rules, check `docs/adr/`. Supersede an ADR rather than contradict it.
- Workflow the owner expects: branch from `main`, keep commits small and logical, run lint,
  typecheck and the affected tests (PostGIS suites against `runsphere_test` when DB code changes),
  then fast-forward merge to `main` and push. Update the roadmap/BUGS markers in the same commit.
  Keep the Android emulator off unless asked. Ask before deleting remote branches or changing
  who can access staff areas.
