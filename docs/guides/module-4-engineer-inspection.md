# Module 4: Engineer inspection and scoring

This guide covers all of module 4: the checklist, the scoring engine, the screens for carrying out and
reviewing an inspection, photos from the camera or gallery, working without a connection, and the
project logo and booking floor-plan uploads.

## What it adds

- **The checklist from your workbook**: 1,044 questions in five checklists (Bedroom 219, Bathroom 207,
  Kitchen 241, Common area 224, External 153), with each question's parameter, defect category,
  severity and defect levels exactly as typed in the workbook.
- **Scoring by the workbook's rules**, calculated only on the server.
- **Engineer area**: an Engineer signs in to their own area, starts an assigned inspection, answers
  space by space on a phone, and submits.
- **Review**: the Super Admin or the managing Admin approves a submitted inspection or sends it back with a note.
- **Photos**: up to 6 per question, taken with the phone camera or picked from the gallery.
- **Working offline**: answers and photos are kept on the phone when there is no connection and sent
  when it returns.
- **Project logo and booking floor plan**: uploaded by the office, shown where they are useful.
- **File storage**: a folder on the server, or an Amazon S3 bucket, chosen by one setting.

## Upgrade

```bash
pnpm install
pnpm db:generate
pnpm db:migrate     # adds the checklist, space, answer, file and photo tables
pnpm db:seed        # loads checklist version 1 from the workbook; changes nothing else
pnpm dev
```

`pnpm db:seed` must be run once: without it, starting an inspection reports that no checklist is loaded.

Uploads work with no further setup: files go to `apps/api/storage`. See [File storage](#file-storage)
before putting the application on a server.

## How scores are calculated

Every question has a severity, and the severity's weight is the most the question can score:
Significant 1, Moderate 0.5, Aesthetic 0.3 (read from the workbook's Rating Guide sheet).

| Answer | Score | Maximum |
| --- | --- | --- |
| Satisfactory | the weight | the weight |
| Defect, level i of n | half the weight x (1 - i/n). The worst level scores 0. | the weight |
| Others | half the weight | the weight |
| Not applicable | not counted | not counted |
| Not answered yet | nothing | the weight |

- **Space rating** = total score / total maximum x 5.
- **Property rating** = the plain average of the space ratings.
- Ratings are shown as a figure to one decimal place with a strip of stars filled to the nearest whole star.

### How this was checked against Excel

A copy of the workbook was made in which the answers cycle through every option, LibreOffice recalculated
it, and the Score and Max Score of all 1,913 question rows on the nine sheets were recorded
(`apps/api/src/modules/scoring/excel-cases.json`). `pnpm test` replays every row through the scoring code
and compares each score, each sheet's totals and each star rating. A second test sends the same answers
through the real API into the database and compares the stored ratings. Both agree with the spreadsheet.

The two scripts that did this are in `tools/checklist/`, so the check can be repeated on a changed workbook.

### Where the application differs from the workbook, on purpose

| Workbook | Application | Why |
| --- | --- | --- |
| The External sheet's totals stop one row short and leave out question 153 | All 153 External questions count | Decision 4 in the architecture document |
| The Dashboard's "External" row reads the Common Area (Utility) sheet, and External (Utility) is not on the Dashboard | Every space inspected is rated and averaged | Decisions 2 and 3 |
| Nine fixed spaces | The engineer confirms the spaces for each home; extra rooms reuse a checklist | Decision 5 |

### One thing in the workbook you should look at

The question "Clearance under the door" has one worded defect level, but the next level cell holds a
single space. The workbook's formula counts that cell, so it treats the question as having two levels and
its one defect scores a quarter of the weight instead of zero. It is the same in all nine sheets.
**The application follows the workbook** (the quarter), so scores match. If the space is a typing slip,
say so: the fix is one value in the checklist and is covered by a test.

## Using it

### Engineer

1. Sign in. You land on **My inspections**, with tabs To start, In progress, Submitted, Completed and All.
2. Open an inspection under **To start**. The page lists the nine spaces from the workbook.
   Rename them, remove the ones this home does not have, or use **Add space** (for example a balcony with the
   External checklist, or a store room with the Bedroom checklist). Then choose **Start inspection**.
3. Open a space. Questions are grouped by parameter (Flooring, Wall Finish, Doors and so on).
   For each one choose Satisfactory, one of the defect descriptions, Others, or Not applicable.
   Each answer is saved as you tap it; the score beside the question and the space's rating update at once.
4. A defect or Others opens a **Remark** box for where it is and what you saw. It is saved by itself a
   moment after you stop typing, and again when you leave the box.
5. **Mark the N unanswered as Satisfactory** at the top of a section answers everything you have not
   touched in that section in one go. Record the defects first, then use it for the rest.
6. Use **Unanswered** at the top to see what is left, and **Defects** to review what you recorded.
7. Back on the inspection, **Submit for review** becomes available when every question in every space is
   answered. After submitting you can read the inspection but not change it.
8. If the reviewer sends it back, it returns to **In progress** with their note at the top. Correct and submit again.

### If the page reloads while you are working

Nothing is lost, and you carry on from the same place. This covers a refresh by mistake, a phone that
closes the browser while the camera is open, and closing the app and opening it again later.

- **Answers** are saved as you tap them. Each one is also written to the phone before it is sent, so
  an answer that was still on its way when the page reloaded is sent again when the page comes back.
- **Remarks** come back into the box exactly as typed, even the last few letters, and are then saved.
- **Photos** that were still uploading are sent again when the page comes back, and stored once.
- **Your place**: the page reopens on the same space, with the same question at the top of the screen
  and the same filter (All, Unanswered or Defects).
- **Before starting**, the spaces you renamed, removed or added are still as you left them.
- **Continue where you stopped** appears at the top of **My inspections** and on the inspection's page.
  It names the space and question, and one tap returns you there.
- A reload while you press **Submit for review** is safe too. Every answer is already saved; the
  inspection shows either as Submitted or still In progress with the button ready to press again.

The place and the text being typed are kept in that browser on that phone, so **Continue** is offered
on the phone you were using. The answers themselves are on the server and show on any device.
One limit: if the phone closes the browser while its camera is open, the picture being taken at that
moment was never handed to the app and has to be taken again. Everything before it is safe.

### Photos

1. Every question has two buttons under it.
2. **Take photo** opens the phone's camera. **Gallery** picks pictures already on the phone, several at once if you like.
3. The app shrinks each picture to 1,600 pixels on its longest side before sending it, so uploads stay
   quick on mobile data. The original on the phone is not touched.
4. Tap a thumbnail to see it full size. **Remove photo** is on that view.
5. A question takes up to 6 photos. They stay with the question if you change its answer;
   removing a space removes its photos.

For a B2C booking, **View floor plan** on the inspection page opens the plan the office uploaded.

### Working without a connection

Before going to a site with poor signal, open the inspection once while online and wait a few seconds.
The app then keeps the inspection, every space and every question on the phone.

- A yellow bar at the top says **You are offline** and counts what is being kept on the phone.
- Answer, write remarks and take photos as usual. A photo that is waiting shows a small cloud mark on its thumbnail.
- Scores read "Score after saving" for answers that have not reached the server, because only the server calculates scores.
- When the connection returns, everything is sent by itself, oldest first. **Send now** does it at once.
- **Submit for review** stays switched off while offline or while anything is still waiting.
- The app opens without a connection too, straight to **My inspections**, as long as you have not signed out.
- If the server refuses something that was waiting (for example the inspection was reassigned while you
  were offline), a red bar explains why and offers **Try again** or **Discard them**.

What to know:

- Offline use is for the installed or deployed app. It is switched off under `pnpm dev`.
  To try it on your computer: `pnpm build`, start the API, then `pnpm --filter @hi/web preview`.
- **Starting** an inspection, adding or removing spaces and submitting all need a connection.
- Waiting answers and photos live in that browser on that phone. Clearing the browser's data, or
  uninstalling the app, before they are sent loses them.
- **Sign out** removes the saved screens and your remembered place from the phone. Anything still
  waiting stays, tied to your account, and is sent the next time you sign in on that phone.
- On a shared phone, sign out when you finish.

To put the app on the home screen: in Chrome on Android choose **Add to Home screen** (or **Install app**);
in Safari on iPhone choose **Share**, then **Add to Home Screen**. It needs HTTPS, so this works on the
deployed site, not on a plain `http://` address other than `localhost`.

### Reviewer (Super Admin, or the Admin who manages the project or booking)

1. A notification arrives when an inspection is submitted. Open it, or find it under **All inspections**
   with status Submitted.
2. **Checklist and rating** shows the property rating, answered count, defects, and each space with its rating.
   Open a space to read the answers; **Defects** lists only the problems with their remarks.
3. Photos appear under their question. Tap one to see it full size. Reviewers cannot add or remove photos.
4. **Approve and complete** makes the rating final, marks the inspection Completed and notifies the engineer.
   **Send back** asks for a note and reopens the inspection for the engineer.

### Project logo (Super Admin)

Open a project, stay on **Overview**, and use **Upload logo** in the Details card. JPEG, PNG or WebP.
The logo appears beside the project's name; **Replace logo** and **Remove** are in the same place.
Module 6 puts it on the project's PDF reports.

### Booking floor plan (Super Admin, or the Admin who manages the booking)

Open the booking's inspection page and use **Upload floor plan**. JPEG, PNG, WebP or PDF.
**View floor plan** opens it, for the office and for the assigned engineer; only the office sees
**Replace** and **Remove**.

## Rules

- Only the engineer the inspection is assigned to can start it, answer and submit. Another engineer gets "not found".
- Reviewers can read answers but not change them.
- Once an inspection is started, its engineer cannot be changed and its unit cannot be deleted.
- An inspection keeps the checklist version it was started with, so loading a newer workbook later never
  changes an existing score.
- Scores sent by a browser are ignored: the server calculates every score from the answer.
- A rating appears in lists and on the dashboard only after the engineer submits; while work is in
  progress the running figure is shown on the checklist only.
- Removing a space deletes its answers and its photos. The screen asks first and says how many.
- Photos can be added or removed only by the assigned engineer and only while the inspection is in progress.
- A file is accepted by what it actually contains, not by its name: a renamed file of another kind is refused.
- Files are never public. Each one is sent only through the API, to a signed-in person who may see that
  inspection, project or booking.
- A photo sent twice (a retry after a dropped connection) is stored once.

## File storage

Settings in `apps/api/.env`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `STORAGE_DRIVER` | `local` | `local` keeps files in a folder. `s3` keeps them in an Amazon S3 bucket. |
| `STORAGE_LOCAL_DIR` | `./storage` | The folder, for `local`. Include it in your backups. |
| `S3_BUCKET`, `S3_REGION` | none | The bucket, for `s3`. Credentials come from the standard AWS environment variables or the server's role. |
| `MAX_UPLOAD_MB` | `8` | Largest file accepted. Larger files are refused with a clear message. |

Keep the bucket private: the application never hands out bucket links.

**The S3 option has been tested only against a stand-in, not a real bucket**, because no AWS account was
available where this was built. Before relying on it, set the four values, upload a logo and a photo, and
confirm they open again. The `local` option was tested fully.

## API

| Method and path | Who | Purpose |
| --- | --- | --- |
| `GET /checklists/current` | All roles | Checklists and default spaces |
| `GET /inspections/:id/checklist` | All roles, scoped | Spaces, progress, ratings, what the caller may do |
| `POST /inspections/:id/start` | Assigned engineer | Start, with an optional list of spaces |
| `POST /inspections/:id/spaces` | Assigned engineer | Add a space |
| `PUT` / `DELETE /inspection-spaces/:id` | Assigned engineer | Rename or remove a space |
| `GET /inspection-spaces/:id` | All roles, scoped | Questions and answers of one space |
| `PUT /inspection-spaces/:id/answers` | Assigned engineer | Save, change or clear up to 300 answers |
| `POST /inspections/:id/submit` | Assigned engineer | Submit for review |
| `POST /inspections/:id/approve` | Super Admin, managing Admin | Complete |
| `POST /inspections/:id/return` | Super Admin, managing Admin | Send back with a note |
| `POST /inspection-spaces/:id/questions/:questionId/photos` | Assigned engineer | Add a photo. The request body is the image itself; the `X-Client-Id` header makes a retry safe. |
| `GET /inspection-photos/:id` | All roles, scoped | The image |
| `DELETE /inspection-photos/:id` | Assigned engineer | Remove a photo |
| `GET /b2b/projects/:id/logo` | Super Admin, the project's Admins | The logo |
| `PUT` / `DELETE /b2b/projects/:id/logo` | Super Admin | Upload, replace or remove the logo |
| `GET /b2c/bookings/:id/floor-plan` | Super Admin, managing Admin, assigned engineer | The floor plan |
| `PUT` / `DELETE /b2c/bookings/:id/floor-plan` | Super Admin, managing Admin | Upload, replace or remove the floor plan |

## Check it

```bash
pnpm test        # includes the 1,913-row comparison with the spreadsheet
TEST_DATABASE_URL=postgresql://.../home_inspection_test pnpm test:e2e
```

`scoring.spec.ts`, `storage.spec.ts`, `inspection-work.e2e-spec.ts` and `uploads.e2e-spec.ts` belong to this module.

The offline behaviour was checked in a real browser against the built app: answer and photograph with
the network off, reload the page offline, reconnect, and confirm the server holds every answer and photo.

Reloading was checked the same way, 19 checks in all: reload while setting up spaces, while typing a
remark, while an answer was still being sent, and while a photo was still uploading; then confirm the
page returns to the same question and filter and the server holds the remark, the answer and one photo.

## What could not be checked here

- **A real phone camera.** The buttons use the standard phone camera and gallery pickers, tested here by
  handing the browser image files. Try both on an Android phone and an iPhone.
- **A real S3 bucket**, as described under File storage.
- **Long offline sessions.** Browsers limit how much a site may keep; a full inspection with many
  photos fits comfortably, but several unsent inspections on an old phone should be tried before relying on it.

## Not in this module

AI suggestions from photos, water quality and re-inspection are module 5.

Uploading a new workbook from the Settings screen is part of module 7. Until then a new checklist version
is produced with `tools/checklist/extract_checklist.py` and loaded by the seed.
