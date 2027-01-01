# Module 1: Sign-in and the Super Admin dashboard

## What it adds

- Sign-in with an email address or mobile number and a password.
- Sessions that stay signed in safely: a 15-minute access token held in memory and a rotating refresh cookie.
- The Super Admin home screen, built entirely from the database.

## First use

1. Follow "First run" in the project README. The seed step creates the first Super Admin from the
   `SEED_SUPER_ADMIN_*` values in `apps/api/.env`.
2. Open http://localhost:5173 and sign in with that email or mobile number.
3. You land on **Home**. A new database shows zeros and empty panels. That is correct: there is no sample data.

## Using the dashboard

| Part | What it shows |
| --- | --- |
| Period filter | All time, Today, This week (Monday to Sunday), This month, or a custom range. The choice is kept in the address bar, so a link shows the same view. |
| Inspection overview | Total inspections in the period, split into Completed, In progress, Pending, Re-inspection and Cancelled. |
| Tiles | B2B projects, Admin users, Engineers (current totals) and B2C inspections (in the period). |
| B2B and B2C split | How many inspections came from each side and how far each has got. |
| Monthly trend | Inspections per month for the last 12 months. Not affected by the period filter. |
| Engineer and project performance | Work assigned, in progress and completed, with average ratings. |
| Lists | New projects, recent, pending and completed inspections, recent reports. Names link to the project or inspection. |

The counting rules are listed under "Rules the dashboard follows" in the README.

## Signing out and sessions

- **Sign out** ends the session on that device.
- Closing the browser does not sign you out; the refresh cookie lasts as long as `REFRESH_TOKEN_TTL_DAYS`.
- If a refresh token is ever replayed (a sign of theft), every session from that login is ended.

## API

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/auth/login` | Sign in |
| `POST /api/v1/auth/refresh` | New access token from the refresh cookie |
| `POST /api/v1/auth/logout` | Sign out |
| `GET /api/v1/auth/me` | Who is signed in |
| `GET /api/v1/super-admin/dashboard?range=month` | Everything on the home screen |
| `GET /api/v1/health` | API and database status |

Full request and response shapes: http://localhost:4000/api/docs

## Check it

```bash
pnpm test                                   # date ranges, timezones, login identifiers
TEST_DATABASE_URL=postgresql://.../home_inspection_test pnpm test:e2e
```

`auth.e2e-spec.ts`, `dashboard.e2e-spec.ts`, `schema.e2e-spec.ts` and `rate-limit.e2e-spec.ts` belong to this module.

## Not in this module

Forgot password by email (module 7, needs an email provider). The Reports, Analytics and Settings
menu items open a page that says which module delivers them.
