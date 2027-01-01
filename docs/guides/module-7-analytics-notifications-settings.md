# Module 7: Analytics, Admin dashboard, notifications by email, settings

## What it adds

- **Admin dashboard**: the Admin's home screen. What is waiting for review, what has no engineer, what is
  planned for today, upcoming B2C bookings, and each project's progress tower by tower.
- **Admin menu** as in the brief: Dashboard, My projects, B2C bookings, Inspections, Assign engineers,
  Re-inspections, Reports, Analytics, Employees, Notifications.
- **Analytics** for the Super Admin (whole platform) and for each Admin (their own projects and bookings):
  period filter (today, this week, this month, custom dates), B2B/B2C filter, project filter, monthly
  trend, stages, average rating, days to complete, where defects are found, how homes are rated,
  engineer performance and project-wise completion.
- **Reports screen**: every inspection that has a report, with search. Download one, **download many as
  one ZIP file**, or **email a report** to the customer.
- **Notifications by email**: every in-app notification is also emailed to the same person, once an email
  service is connected. New notifications: **Inspection reminder** (morning of the inspection),
  **Re-inspection required** and **Re-inspection assigned**.
- **Settings** (Super Admin): company name and contact details printed on reports and emails, the
  reminder time, email and SMS switches, a test email button, and **checklist versions** with upload of
  a new scoring workbook.
- **Employees** (Admin): the engineers who work with the Admin, with **Reset password**.

## Decisions taken from your answers

| You said | What was built |
| --- | --- |
| Forgotten passwords are updated from the Admin or Super Admin dashboard | No "forgot password" email. The Super Admin resets any Admin or engineer (as before). An Admin can now reset the engineers of their own team. The sign-in page tells people to ask their administrator. |
| "We just send email" for reports | A report goes to a customer only when a Super Admin or Admin presses **Email report**. Nothing is sent to customers automatically. |
| Reminder on the morning of the inspection only | One reminder per inspection, on the day, at the time set in Settings (08:00 to start with). |
| Email service: not named | Built for **SMTP**, which every email service offers, and left switched off until its details are entered. |
| SMS service: not answered | **Not connected.** The queue, the switch in Settings and the place for a provider are ready; see "Connecting SMS" below. |

## Upgrade

```bash
pnpm install        # adds nodemailer (email) and exceljs (reading an uploaded workbook)
pnpm db:generate
pnpm db:migrate     # adds outbound_messages, app_settings and one column on notifications
pnpm dev
```

## Connecting email

Add the details of your email service to `apps/api/.env` and restart the API:

```bash
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_USER=your-user
SMTP_PASSWORD=your-password
MAIL_FROM=Your Company <reports@your-domain.com>
WEB_PUBLIC_URL=https://app.your-domain.com
```

Then sign in as Super Admin, open **Settings**, and press **Send test email**. If the service refuses, the
screen shows its reason.

- The password stays in the server's environment. It is never stored in the database or shown on a screen.
- `MAIL_FROM` must be an address your service lets you send from, or messages land in spam or are refused.
- Until email is connected, nothing is queued; the app works as before and the screens say email is not connected.

## Using it

**Admin: dashboard.** Sign in as an Admin. The first row counts inspections by where they stand. Below,
"Waiting for your review" and "Needs an engineer" are the two lists to work through; each row opens
the inspection. "Project progress" shows, for each tower, how many units are completed, in progress
and not started. A unit stands where its newest inspection stands, so a requested re-inspection moves
the unit back until it is done.

**Analytics.** Choose a period at the top right and, if you like, B2B or B2C and a project. The address
bar keeps the choice, so a view can be bookmarked or sent to a colleague. Defects, ratings and days to
complete count **approved** inspections only. The monthly chart always shows the last 12 months.

**Reports.** Search by code, project, unit or customer. Tick reports (or "Choose every finished report on
this page") and press **Download as ZIP**; choices are kept while you move between pages, up to 100 at a
time. **Email** opens a small form: for a B2C booking the customer's address is filled in; for a B2B
unit, type the buyer's address. The message is optional. The form lists who the report was sent to before.

**Emailing rules.**
1. Only the report of an **approved** inspection can be emailed.
2. The newest finished version is sent. If it was created before the approval, the screen asks you to
   create a new version first, so a customer never gets a report marked "Not yet reviewed".
3. A report larger than 15 MB is not emailed (most mail services refuse it); download it instead.
4. A failed email is tried three times. If it still fails, whoever pressed Send gets a notification.

**Settings.** Company name, phone, email and website appear on the cover and last page of every report
created from then on, and at the end of every email. Reports already created keep what they were printed with.

**Reminders.** At the time set in Settings, each engineer gets one reminder for every inspection planned
for that day that is assigned to them and not started. An inspection assigned after the reminder time
is not reminded again that day: the assignment itself has just told the engineer. If the server was
down at the set time, the reminders go out when it is back, the same day.

**Employees (Admin).** Lists the engineers on the Admin's projects and those assigned to the Admin's
inspections. **Reset password** sets a temporary password; the engineer is signed out everywhere and
must choose their own password at the next sign-in. An Admin cannot add, edit or deactivate accounts,
and cannot reach engineers outside their team, other Admins, or the Super Admin.

## Checklist versions

The checklist (questions, severities, defect levels and the workbook's weights) is read from the scoring
workbook. **The way the rating is calculated is program code and is not changed by an upload.**

1. **Settings > Inspection checklist > Upload a scoring workbook.** The file must be an `.xlsx` with the
   same sheet names and columns as the scoring workbook (the nine space sheets and "Rating Guide").
2. The workbook is read into a **draft**. The draft shows, per kind of space, how many questions were
   added, removed and changed compared with the checklist in use, the weights it read, and anything it
   noticed (for example a stray space in a level cell, which the workbook's own count includes).
3. **Start using version N** makes it the checklist for inspections started from then on. The previous
   version is retired, not deleted.
4. **Inspections already started keep the checklist they began with.** Their answers, scores and
   ratings do not change. A re-inspection keeps the checklist of the inspection it follows.

If the workbook cannot be used, the screen says which sheet and row is wrong and nothing is stored.
The reader was checked against the workbook you supplied: it produces exactly the 1,044 questions,
weights and notes that are loaded today.

## Connecting SMS

SMS was not chosen, so nothing is sent by SMS. To add it later:

1. Tell me the provider (MSG91, Twilio, Fast2SMS or another).
2. One class is added in `apps/api/src/modules/messaging/sms.provider.ts` and its name in `SMS_PROVIDER`.
3. In India, each SMS text must be registered with the provider as a **DLT template** before it is
   delivered. The notification texts will need to be registered in that form. This is the provider's
   and the regulator's rule, and it usually takes a few days.

The Settings switch "Send a copy of each notification by SMS" then takes effect with no other change.

## Rules built in

1. An Admin's dashboard, analytics, reports and team only ever include their own projects and the
   bookings assigned to them. Asking for another project by its id shows nothing.
2. Engineers have none of these screens; the API answers 403.
3. Settings, test email and checklist versions are for the Super Admin only.
4. Every email is queued in the database and sent in the background, so no screen waits on the mail
   server. Several copies of the API never send the same message twice.
5. The record of each sent report (to whom, when, by whom, which version) is kept.
6. Setting changes, checklist uploads and publications, emailed reports, bulk downloads and password
   resets are written to the activity log.

## API

| Method and path | Who | What |
| --- | --- | --- |
| `GET /analytics?range=&from=&to=&source=&projectId=` | Super Admin, Admin | Analytics, limited to the caller's scope |
| `GET /admin/dashboard` | Admin | The Admin's home screen |
| `GET /admin/engineers`, `POST /admin/engineers/:id/reset-password` | Admin | The Admin's team |
| `GET /reports?q=&source=&projectId=&page=&limit=` | Super Admin, Admin | Inspections with a report |
| `POST /reports/bulk-download` | Super Admin, Admin | ZIP of the chosen reports |
| `POST /reports/:inspectionId/send`, `GET /reports/:inspectionId/deliveries` | Super Admin, Admin | Email a report, and who it was sent to |
| `GET /settings`, `PUT /settings`, `POST /settings/test-email` | Super Admin | Settings |
| `GET /checklist-versions`, `POST /checklist-versions`, `POST /checklist-versions/:id/publish`, `DELETE /checklist-versions/:id` | Super Admin | Checklist versions |
| `GET /inspections?kind=REINSPECTION` | as before | New filter: only re-inspections |

## Also changed in this module

- **Report after a quick approval.** If the office approved an inspection before the report from the
  submission had been printed, the report could still say "Not yet reviewed" and no second one was
  made. Now the report waiting to be printed is given the approved state, or a new version follows the
  one being printed, so the newest report always shows the approval.
- The Report card and the Reports screen say when a report was last emailed and to whom.
- The inspections list can be narrowed to re-inspections (used by the Admin's Re-inspections screen).

## Checked, and not checked

Checked here: 32 new API tests and 7 new unit tests (scope, reminders, email queue and retries, report
sending rules, ZIP download, settings, checklist upload and publication), run with the whole suite,
and a walkthrough of 55 checks in a real browser against a local mail server: emails were really sent
over SMTP, the PDF attachment was opened, the ZIP was unpacked, and the reminder went out from the
running server by itself.

Not checked here, so please try once on your side:

- **Your real email service.** Sending was tested against a local SMTP server, not Gmail, Zoho, SES or
  any other provider. Use the test email button first.
- **Whether emails land in the inbox or in spam.** That depends on your domain's SPF and DKIM records,
  which your email provider explains how to set.
- **SMS.** Nothing was built to send SMS.
- **A workbook you have edited yourself.** The reader was tested with your original workbook and with
  copies changed by the tests.
- **A notice in the server log.** While running, the database driver prints "Calling client.query() when
  the client is already executing a query is deprecated". It comes from inside Prisma, not from this
  application's code, and nothing fails. It is on the list for module 8, with the library upgrades.
