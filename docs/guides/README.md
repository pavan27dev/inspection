# Module guides

One guide per module: what it adds, how to use it step by step, the rules it follows, and how to check it.

| Module | Guide | Status |
| --- | --- | --- |
| 1 | [Sign-in and the Super Admin dashboard](module-1-sign-in-and-dashboard.md) | Built |
| 2 | [Admin and Engineer accounts](module-2-accounts.md) | Built |
| 3 | [Projects and bookings](module-3-projects-and-bookings.md) | Built |
| 4 | [Engineer inspection and scoring](module-4-engineer-inspection.md) | Built |
| 5 | [AI suggestions, water quality, re-inspection](module-5-ai-water-reinspection.md) | Built. AI needs your API key; see the guide. |
| 6 | [PDF reports](module-6-pdf-reports.md) | Built. Needs Chrome, Chromium or Edge on the server. |
| 7 | [Analytics, Admin dashboard, notifications by email, settings](module-7-analytics-notifications-settings.md) | Built. Email needs your email service's details; SMS is not connected. |
| 8 | [Hardening, Docker and deployment](module-8-deployment-and-hardening.md) | Built. The Docker images are built on your server for the first time; see "Checked, and not checked". |

Setup, upgrade steps and commands are in the [project README](../../README.md).

## What later modules need from you

| Module | Needed | Why |
| --- | --- | --- |
| 4 | Your view on the "Clearance under the door" question described in the module 4 guide | The workbook counts a blank cell as a defect level there |
| 5 | An Anthropic API key and a first real test of AI suggestions | The connection to Claude could not be run where this was built |
| 6 | Your company logo and brand colours, if the cover should carry them | The cover shows the company name and the project's logo for now |
| 7 | The SMTP details of your email service, and a first test email from Settings | Emails were sent to a local test server only |
| 7 | An SMS provider, if you want SMS | Nothing is sent by SMS until one is connected |
| 8 | A Linux server, your domain pointed at it, and the first installation | The images and a real certificate could not be tried where this was built |

Module 4 follows the recommendation given for each of the seven scoring decisions in the architecture document. Say if any should change.

## Decided and built

### Module 6: page header in the PDF report

Built as you described it: every page from the second onwards has a header on the left with the kind of
inspection (**B2B** or **B2C**), the flat name and unit number, then **Inspection Report**, a line under
it, and the report continuing below. The cover has none. The exact wording for each case is in the
[module 6 guide](module-6-pdf-reports.md#the-header-exactly). One thing to confirm: the B2B header
includes the tower (`Green Meadows, Tower A, Unit 101`).
