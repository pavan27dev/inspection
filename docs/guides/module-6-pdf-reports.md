# Module 6: PDF reports

## What it adds

- An **A4 PDF report**, created by itself as soon as the engineer submits the inspection, and again when
  the office approves it. It can also be created at any time from the inspection's page.
- **Each space opens with its own details**: up to four general pictures, the floor area, key dimensions,
  materials and brands, recorded by the engineer in a new **Space details** section.
- **Issues only, space by space.** The list of every check is no longer in the report (one setting brings it back).
- **Each issue with its comment and its photos together**: what was found, the engineer's remark, and the
  photos taken for it directly beneath, grouped by space and by item (Flooring, Doors, Windows and so on).
- Your **page header**: from the second page onwards, on the left, `B2B` or `B2C`, the flat name and unit
  number, then `Inspection Report`, with a line under it and the report continuing below. The first page
  is the cover and has no header.
- **Versions**: every request makes a new version and earlier versions stay available.
- Reports are **created in the background**. The request returns at once, the page shows progress, and
  the person who asked gets a notification when it is ready.

## What you need

**Chrome, Chromium or Microsoft Edge, version 131 or newer, on the machine that runs the API.**
The report is printed by the browser (through Puppeteer), which is what makes the header and the page
numbers possible. Every Windows PC has Edge, and most machines have Chrome, so usually there is nothing
to install. The API finds the browser in its usual place. If yours is somewhere else, set
`REPORT_BROWSER_PATH` in `apps/api/.env`.

If no browser is found, everything else works; the Report card says that report creation is not set up.

## Upgrade

```bash
pnpm install        # adds puppeteer-core (it does not download a browser)
pnpm db:generate
pnpm db:migrate     # adds report columns, space details and the space_pictures table
pnpm dev
```

Optional settings in `apps/api/.env`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `REPORT_COMPANY_NAME` | `Home Inspection` | The name printed on the cover |
| `REPORT_AUTO_CREATE` | `on` | `off` stops reports being created by themselves on submit and on approval |
| `REPORT_FULL_CHECKLIST` | `off` | `on` adds the list of every check with its answer and score at the end |
| `REPORT_BROWSER_PATH` | found automatically | Where Chrome, Chromium or Edge is |
| `REPORT_TAGGED_PDF` | `off` | `on` adds accessibility tags for screen readers; the file is several times larger |
| `REPORT_WORKER` | `on` | `off` on a copy of the API that should take requests but not print |

## Using it

**Engineer: space details (before submitting)**

1. Open a space. Above the questions is **Space details**; tap it to open.
2. **Add pictures**: up to four general pictures of the space, from the camera or gallery.
3. **Area**: add a row for each rectangle of floor and type its length and width in feet. The total is
   worked out for you (for example 4.67 x 8.67 and 1 x 2.58 make 43.07 sq ft).
4. **Dimensions**: flooring (tile size), door height, ceiling height, window dimension, height of wall
   tiles, railing height. Type them as you would say them: `6.8 ft`, `2.0 X 2.0 ft`.
5. **Materials**: flooring, wall finish, door, windows, railing.
6. **Brands**: a bedroom, living area or balcony asks for switchboard, fan, light, windows and AC; a
   bathroom for switchboard, WC, faucets, light, exhaust fan, counter top and water heater; a kitchen for
   switchboard, light, water heater and exhaust fan.
7. Press **Save space details**. Leave a field empty when it does not apply; the report prints `NA`.

All of it is optional and none of it changes the rating. It needs a connection to save.
A re-inspection starts with the details of the first inspection (not its general pictures).

**What happens by itself**

1. The engineer presses **Submit for review**. Version 1 of the report is created within about a minute
   and the engineer gets a notification. Its cover says **Not yet reviewed**.
2. The office presses **Approve and complete**. The next version is created, now naming the reviewer.
3. If the office sends the inspection back and the engineer submits again, another version is created.

**Super Admin, or the Admin who manages the project or booking**

1. Open an inspection that has been submitted. A **Report** card is on its page.
2. The card shows the newest version with its number of pages and size.
   **Download** saves `B2B-000001-inspection-report-v2.pdf`. **Open** shows it in a new tab.
3. **Create a new version** prints the inspection again as it is now, for example after the project was
   renamed. Earlier versions move to **Earlier versions** and can still be downloaded.
4. While a report is being created the card says so; you can stay or leave the page.

**Engineer**

On their own submitted inspections the engineer sees the Report card with **Download** and **Open**.
They cannot press Create; their report is the one created when they submit.

## What the report contains

| Part | What it shows |
| --- | --- |
| Cover (page 1) | Company name, the project logo if one was uploaded, "Home Inspection Report", the flat and unit, the property rating with stars, inspection number, date, engineer and reviewer, and the customer for a B2C booking |
| Summary | Property details, the number of defects by severity, the rating of each space, and how the rating is worked out |
| Compared with the earlier inspection | In a re-inspection report only: Fixed, Still open, Changed and New, item by item |
| Space by space | Each space starts on a new page with its general pictures, an area table (dimension and area for each row, and the total), then dimensions, materials and brands. A part that was not recorded is left out. Then the issues, item by item. Each issue is one block: a number and band in the severity colour (red Significant, amber Moderate, slate Aesthetic), what was found in the checklist's words, the engineer's remark, the check it belongs to, and its photos directly beneath |
| Water quality | The readings that were taken, with their pictures. Left out when none were taken |
| Full checklist | Only when `REPORT_FULL_CHECKLIST=on`: every check with its answer and the score it earned |
| Sign-off | Who inspected and when, who approved and when |

Every page after the cover has your header at the top and, at the bottom, the inspection number with the
report version on the left and `Page 2 of 68` on the right.

A full home (nine spaces, 1,913 checks, 54 photos) came to 68 pages and 665 KB, created in about 3 seconds
on the machine this was built on. Photos are redrawn at print size (300 dots per inch), so a report with
many photos stays small enough to email.

## Rules

- A report can be created from the moment the engineer submits. While an inspection is back with the
  engineer for corrections, no new report can be created; the earlier versions stay.
- A report made before approval says "Not yet reviewed" on its cover and in the sign-off.
- Asking for a report **freezes what it prints** at that moment: answers, scores, names and the checklist
  rules. A version never changes afterwards, whatever happens to the project or the checklist.
- Asking again while a report is being created does not start a second one.
- A report is tried up to three times. If it still fails it is marked as not created, the person who asked
  is told, and it can be tried again. The technical reason is in the API's log, not on the screen.
- Reports are private files like photos: each download goes through the API with the same access checks
  as the inspection. There are no public links.
- While it prints, the report page can load only the pictures of that one report. It cannot reach the
  internet, and anything typed by a person is printed as text.
- The ratings in the report are the stored ones from the scoring engine. The report does not calculate.

## The header, exactly

- B2B: `B2B  |  Green Meadows, Tower A, Unit 101  |  Inspection Report`
- B2C with a society name and flat number: `B2C  |  Lake View Residency, Flat 304  |  Inspection Report`
- B2C with neither: `B2C  |  12 Main Road, Indiranagar  |  Inspection Report` (the address as entered on the booking)

A re-inspection uses the same header; its cover says "Home Re-inspection Report".
To change the wording or leave the tower out, the one place is `reportHeaderText` in
`apps/api/src/modules/reports/report-template.ts`.

## API

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /reports/generate/:inspectionId` | Super Admin, managing Admin | Queue a new version. Returns 202 at once. |
| `GET /reports/:inspectionId` | Those two and the assigned engineer | Every version with its state |
| `GET /reports/:inspectionId/status` | Same | The newest version only |
| `GET /reports/:inspectionId/download?version=2` | Same | The PDF. Without `version`, the newest finished one. |
| `GET /inspection-spaces/:id/details` | All roles, scoped | A space's pictures, area, dimensions, materials and brands |
| `PUT /inspection-spaces/:id/details` | Assigned engineer | Save area rows, dimensions, materials and brands |
| `POST /inspection-spaces/:id/pictures` | Assigned engineer | Add a general picture (up to four) |
| `GET` / `DELETE /space-pictures/:id` | Read: all roles, scoped. Delete: assigned engineer | A general picture |

## Check it

```bash
pnpm test
TEST_DATABASE_URL=postgresql://.../home_inspection_test pnpm test:e2e
```

`report-template.spec.ts`, `reports.e2e-spec.ts` and `space-details.e2e-spec.ts` belong to this module. The second prints real PDFs
with your browser and reads them back page by page: no header on the cover, the header first on every
other page, the right page numbers, and the findings, readings and names in the text.
It needs the free Poppler tools (`pdftotext`, `pdfimages`) to read the PDFs. Without them, or without a
browser, those checks are skipped and the test output says so.

## How it differs from the architecture document, and why

- **The queue is the database, not Redis and BullMQ.** A request adds a row to `inspection_reports`; the
  worker claims rows one at a time, safely across several copies of the API, and picks up again after a
  restart. This needs nothing extra to run on your computer. Redis and BullMQ belong with module 8,
  where the worker becomes its own container; say if you want them sooner.
- **The worker runs inside the API for now.** `REPORT_WORKER=off` already lets an API copy leave the
  printing to another copy. A separate worker image with its own Chromium is part of module 8.

## What could not be checked here

- **Your fonts.** The report uses Arial, which Windows and macOS have. On a Linux server it uses
  Liberation Sans, which looks the same; a server image without either would fall back to another font.
  Module 8's Docker image will install it.
- **Real site photos.** Tested with generated pictures, including one the size of a phone photo. Create a
  report from a real inspection and look through it once.
- **Printing on paper.** The PDF was checked on screen and by reading its text, not on a printer.

## Not in this module

- Sending the report to the customer by email, and downloading several reports at once. Both wait for the
  email provider in module 7.
- A disclaimer page and a contact page. Send the wording and the details and they go in.
- A logo of your own company on the cover. The cover shows the company name from `REPORT_COMPANY_NAME` and
  the project's logo. Send your logo and brand colours and they go in.
