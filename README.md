# Home Inspection Management System

Modules 1 to 6: real sign-in, the Super Admin dashboard on live data, Admin and Engineer accounts,
B2B projects, B2C bookings and engineer assignment, the engineer's inspection with the checklist and
5-star scoring from the workbook, photos, working without a connection, AI suggestions from photos,
water quality readings, re-inspection and A4 PDF reports.

Step-by-step instructions for each module are in [`docs/guides`](docs/guides/README.md).

## What is built so far

| Area | Status |
| --- | --- |
| Sign-in by email or mobile number, bcrypt passwords | Built |
| 15-minute access token, rotating refresh cookie, sign-out, theft detection | Built |
| Role guard (Super Admin, Admin, Engineer) enforced in the API | Built |
| Super Admin dashboard: totals, B2B and B2C split, trend, engineer and project performance, lists, period filter | Built |
| Database: 30 tables for users, projects, units, B2C bookings, inspections, checklist, spaces, answers, files, photos, water readings, AI suggestions, reports, notifications, outgoing messages, settings, activity log | Built |
| Create, edit, activate and deactivate Admin and Engineer accounts; search, status filter, pagination | Built (module 2) |
| Temporary passwords: set by the Super Admin, replaced by the user at first sign-in | Built (module 2) |
| Password reset by the Super Admin; change your own password | Built (module 2) |
| Onboard B2B projects: details, Admins, towers, floors, units, Engineers | Built (module 3) |
| Project page: summary, unit-by-unit inspection status with filters, towers and units editor, team | Built (module 3) |
| B2C bookings numbered B2C01, B2C02 ..., with duplicate prevention | Built (module 3) |
| Assign and change engineers (one or many units), cancel and restore inspections | Built (module 3) |
| All inspections list with search and filters, inspection details page | Built (module 3) |
| Admin area: Admins see and manage only their own projects and bookings | Built (module 3) |
| In-app notifications for assignments and changes | Built (module 3) |
| Forgotten passwords: reset from the Super Admin's or the Admin's dashboard (no reset by email, by your choice) | Built (modules 2 and 7) |
| Checklist from the workbook: 1,044 questions in five checklists | Built (module 4) |
| 5-star scoring on the server, checked row by row against the spreadsheet | Built (module 4) |
| Engineer area: start, answer space by space, submit; review, approve or send back | Built (module 4) |
| Photos from the camera or gallery, up to 6 per question | Built (module 4) |
| Offline: answers and photos kept on the phone and sent when the connection returns | Built (module 4) |
| A page that reloads returns to the same space, question and filter; typed remarks and unsent answers are kept | Built (module 4) |
| Project logo and booking floor-plan uploads; file storage in a folder or S3 | Built (module 4) |
| AI suggestions from a photo, which the engineer accepts, edits or rejects | Built (module 5). Needs your Anthropic API key. |
| Water quality: value and picture for pH, TDS, hardness and chlorine | Built (module 5) |
| Re-inspection: request, linked inspection, re-check of earlier defects, comparison | Built (module 5) |
| A4 PDF report with the page header from page 2, versions, background creation | Built (module 6). Needs Chrome, Chromium or Edge 131 or newer on the server. |
| Admin dashboard and the Admin menu from the brief; analytics with period, B2B/B2C and project filters | Built (module 7) |
| Reports screen: search, download, bulk download as ZIP, email a report to the customer | Built (module 7). Emailing needs your email service. |
| Notifications by email; morning reminder; re-inspection notifications | Built (module 7). Needs your email service. |
| Settings: company details, reminder time, email and SMS switches, checklist versions with workbook upload | Built (module 7) |
| Notifications by SMS | Ready to connect; no SMS service chosen yet |
| Activity log screen for the Super Admin; start-up safety checks; request log; rate limit as a setting | Built (module 8) |
| Docker images, Compose file for one Linux server, automatic HTTPS, nightly backups, restore | Built (module 8). The images have not been built yet; see the guide. |
| Load test tool to run on your own server | Built (module 8) |

There is no sample data. A new database shows zeros and empty states until real records exist.

## Requirements

- Node.js 22.12 or newer
- Chrome, Chromium or Microsoft Edge, version 131 or newer, for PDF reports (every Windows PC has Edge)
- pnpm 10: `npm install -g pnpm@10`
- PostgreSQL 16, one of:
  - Docker Desktop, then `pnpm db:up` starts a database for you, or
  - PostgreSQL installed on your computer, with an empty database you create yourself.
    Put its address in `DATABASE_URL` in step 2 below.

The commands below work the same in macOS, Linux and Windows PowerShell.

## First run

```bash
pnpm install

# 1. Database
pnpm db:up                               # or point DATABASE_URL at your own PostgreSQL

# 2. API settings
cp apps/api/.env.example apps/api/.env
#    Set JWT_ACCESS_SECRET (the file shows a command that generates one)
#    Set the four SEED_SUPER_ADMIN_* values. The password needs at least 12 characters.

# 3. Schema and the first Super Admin
pnpm db:generate
pnpm db:migrate
pnpm db:seed
#    Then delete SEED_SUPER_ADMIN_PASSWORD from apps/api/.env.

# 4. Start everything
pnpm dev
```

Leave that terminal open. To stop, press Ctrl+C. Next time, only `pnpm dev` is needed
(and `pnpm db:up` first if you use Docker and it is not running).

- Web app: http://localhost:5173
- API: http://localhost:4000/api/v1
- API docs (Swagger): http://localhost:4000/api/docs

Sign in with the Super Admin email or mobile number you seeded.

### If a step fails

| Message | Cause and fix |
| --- | --- |
| `Invalid environment configuration` | A value in `apps/api/.env` is missing or too short. The message names it. |
| `connect ECONNREFUSED` or `Can't reach database server` | PostgreSQL is not running, or `DATABASE_URL` points to the wrong place. |
| `SEED_SUPER_ADMIN_... is required` | Fill in the four `SEED_SUPER_ADMIN_*` lines in `apps/api/.env`, then run `pnpm db:seed` again. |
| The web page says it cannot reach the server | The API is not running. Check the `pnpm dev` terminal for an error from `apps/api`. |
| `Cannot find module ... generated/prisma` | Run `pnpm db:generate`. |

## Upgrading from an earlier zip

Copy the new files over your project (keep your `apps/api/.env`), then:

```bash
pnpm install
pnpm db:generate
pnpm db:migrate     # applies whatever migrations your database does not have yet
pnpm db:seed        # loads the checklist from the workbook; safe to re-run
pnpm dev
```

Sign in again afterwards. Nothing you created earlier is changed.

Uploaded files go to `apps/api/storage` unless you set `STORAGE_DRIVER` in `apps/api/.env`
(the new lines are in `apps/api/.env.example`; none is required). Back that folder up with the database.

**If your PostgreSQL is not the Docker one from `pnpm db:up`.** From this version the API pins every
database session to UTC. Before, a PostgreSQL whose own timezone was not UTC (one installed directly on
a computer takes the computer's timezone) stored times shifted by that offset. Check with
`psql -c "SHOW timezone"`. If it prints anything other than `UTC` or `Etc/UTC`, the "last sign-in" and
"added" times recorded so far are off by that offset; new records are correct. With only test data the
simplest fix is to recreate the database and run `pnpm db:migrate` and `pnpm db:seed` again. The Docker
database was always UTC and needs nothing.

## Putting it on a server

Everything for one Linux server (Docker images, HTTPS, backups) is in the `deploy` folder. Follow
[docs/guides/module-8-deployment-and-hardening.md](docs/guides/module-8-deployment-and-hardening.md).

## Check the migrations on your machine (do this once)

The SQL in `apps/api/prisma/migrations/*/migration.sql` was written by hand and tested
against PostgreSQL 16, because the environment it was built in could not download Prisma's migration
engine. It follows Prisma's naming rules, and `test/schema.e2e-spec.ts` reads every model against a
database built only from those files. Prisma itself has not yet compared the two. After `pnpm db:migrate`, run:

```bash
cd apps/api
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

An empty result means `schema.prisma` and the database agree. A few things in the migrations are
deliberately outside `schema.prisma`: the check constraints on `inspections`, the check constraints on `inspection_answers`,
`inspection_spaces`, `ai_suggestions` and `water_readings`, the three code sequences (`b2c_booking_code_seq`, `project_code_seq`,
`b2b_inspection_code_seq`), and the partial unique indexes
`inspection_assignments_one_active_per_inspection` and `checklist_versions_one_published`. If the output only proposes dropping those
indexes, that is expected and must not be applied. If it prints anything else, send the output back
before creating any further migration.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Shared types in watch mode, API with reload, web app with hot reload |
| `pnpm build` | Production build of all three packages |
| `pnpm typecheck` | TypeScript check across the workspace |
| `pnpm test` | Unit tests: scoring against the spreadsheet (1,913 rows), file storage, the AI connection, the report page, date ranges, timezones, login identifiers |
| `pnpm test:e2e` | API tests against a real database. Needs `TEST_DATABASE_URL`. |
| `pnpm db:migrate` | Apply migrations (`prisma migrate deploy`) |
| `pnpm db:seed` | Create roles, permissions, the checklist and the first Super Admin. Safe to re-run. |

### Running the API tests

The tests drop and rebuild the database named in `TEST_DATABASE_URL` from the migration files, so the
name must contain `test` or they refuse to run.

```bash
createdb home_inspection_test   # once
TEST_DATABASE_URL=postgresql://inspection:inspection@localhost:5432/home_inspection_test pnpm test:e2e
```

## Layout

```text
tools/checklist Scripts that read the scoring workbook into the checklist and the Excel test cases
apps/api        NestJS REST API, Prisma schema and migrations, tests
apps/web        React + Vite + Tailwind web app
packages/contracts   Zod schemas and types shared by API and web
```

## Rules the dashboard follows

- **Buckets.** Pending = Not assigned + Assigned. In progress = In progress + Submitted + Under review.
  Completed = Completed. Re-inspection required and Cancelled are counted on their own.
  The map lives in `packages/contracts/src/enums.ts` and is the only definition.
- **Period filter.** An inspection belongs to a period by its inspection date; one that is not scheduled
  yet is placed by the date it was created. Reports use their generation date.
- **Always current, never filtered.** B2B projects, Admin users and Engineers are current totals.
  Users count when active or invited, not when deactivated.
- **Timezone.** "Today", "this week" (Monday to Sunday) and months use `APP_TIMEZONE`, default Asia/Kolkata.
- **Monthly chart.** Always the 12 months ending with the current month.
- **Engineer performance.** Counts inspections currently assigned to the engineer. Cancelled
  inspections are not workload.
- **Project completion.** Completed inspections divided by the project's inspections in the period.

## How accounts work

1. The Super Admin opens **Admin users** or **Employee users** and adds a person with a temporary password
   (typed, or made with **Generate**).
2. The sign-in details are shown once, with a copy button. The password is stored only as a bcrypt hash,
   so it cannot be shown again; use **Reset password** if it is lost.
3. The person signs in with their email or mobile number. Until they set their own password, every screen
   and every API route except "change my password" is closed to them.
4. **Deactivate** signs the person out on every device at once and blocks sign-in. **Activate** restores it.
   Nothing is deleted.

## Who can do what (enforced by the API)

| | Super Admin | Admin | Engineer |
| --- | --- | --- | --- |
| Create, edit, delete projects; towers, floors, units; assign Admins | Yes | No | No |
| See a project and its inspections | All | Only projects they are assigned to | No |
| Edit a project's engineer team | Yes | Only if the Super Admin ticked "Manage engineers" for them | No |
| Create and edit B2C bookings | All | Only their own | No |
| Assign or change an engineer, cancel, restore | All | Their projects and bookings | No |
| Read inspections | All | Their projects and bookings | Only those assigned to them now |
| Start, answer and submit an inspection | No | No | Only the one assigned to them |
| Add or remove photos on a question | No | No | Only on the one assigned to them, while in progress |
| Upload a project logo | Yes | No | No |
| Upload a booking floor plan | All | Their own bookings | No (can open it) |
| Ask for an AI suggestion; accept, edit or reject it | No | No | Only on the one assigned to them, while in progress |
| Record water readings | No (can read) | No (can read) | Only on the one assigned to them, while in progress |
| Request a re-inspection of a completed inspection | All | Their projects and bookings | No |
| Create a PDF report by hand | All | Their projects and bookings | No (theirs is created when they submit) |
| Download a PDF report | All | Their projects and bookings | Their own submitted inspections |
| Approve a submitted inspection or send it back | All | Their projects and bookings | No |

A record outside a person's scope answers 404, exactly as if it did not exist. The filters live in
`apps/api/src/common/access/scope.ts`, and the tests in `apps/api/test` try each crossing.

## Security notes

- The access token is kept in memory only and is never written to the phone or computer.
- For offline use an engineer's phone keeps the screens they opened, their unsent answers and photos, and
  their name and role (no token, no password). To return to the same place after a reload, the browser
  also keeps which space and question was open and any remark still being typed.
  Signing out removes the saved screens and that place. Records are always
  saved on the server; the phone only holds copies and what is waiting to be sent.
- Uploaded files are private: each is sent only through the API after the same access checks as the
  record it belongs to, and its type is decided from its contents.
- The AI provider's key is read from the server's settings, sent only to the provider, and never
  returned by any endpoint or written to a log. A photo goes to the provider only when the assigned
  engineer asks for a suggestion on it.
- The refresh token is an HttpOnly cookie scoped to `/api/v1/auth`; the database stores only its SHA-256 hash.
- Replaying an already-rotated refresh token ends every session in that login.
- Deactivating a user takes effect on their next request, not when their token expires.
- Passwords need at least 10 characters. Changing or resetting a password signs out the user's other devices.
- The Admin endpoints can only reach Admin accounts and the Engineer endpoints only Engineer accounts;
  neither can read or change a Super Admin.
- Login is limited per address (`LOGIN_RATE_LIMIT_PER_MINUTE`). Behind a reverse proxy, set `TRUST_PROXY`
  so the limit sees the visitor's address rather than the proxy's.
- In production serve the web app and the API from one domain over HTTPS, so the cookie stays same-site.
- Every database session runs in UTC, whatever the server's own timezone. Dates are shown in `APP_TIMEZONE`.
- Booking and project codes come from database sequences, and a per-customer lock guards the duplicate
  check, so simultaneous requests cannot produce the same code or the same booking twice.
