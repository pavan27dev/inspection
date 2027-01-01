# Module 5: AI suggestions, water quality and re-inspection

## What it adds

- **AI suggestions from photos.** On a question with a photo, the engineer can ask Claude what the photo
  shows. The suggestion appears beside the question. Nothing is answered until the engineer accepts it,
  edits it, or rejects it.
- **Water quality.** For pH, TDS, hardness and chlorine: a value field and a picture each. There are no
  limits and no pass or fail, as you asked.
- **Re-inspection.** The office asks for a completed inspection to be checked again. A new, linked
  inspection starts from the earlier answers; the engineer updates what has changed; a comparison shows
  what was fixed. The first inspection is never altered.

## Upgrade

```bash
pnpm install
pnpm db:generate
pnpm db:migrate     # adds water_readings and ai_suggestions, and one column on inspections
pnpm dev
```

Water quality and re-inspection work straight away. AI suggestions stay switched off until you set them up.

## Setting up AI suggestions

1. Create an API key in your Anthropic account (Claude Console).
2. In `apps/api/.env` add:

   ```bash
   AI_PROVIDER=anthropic
   ANTHROPIC_API_KEY=your-key
   AI_MODEL=claude-haiku-5-5
   ```

3. Restart the API. Engineers now see **Suggest from photo** under a question's photos.

Things to know before switching it on:

- **This has not been run against the real Claude API.** The place this was built cannot reach it. The
  request follows Anthropic's published format (image as base64, one forced structured reply) and was
  tested against a stand-in server that answers in that format. Your first real request is the real test:
  add a photo, press **Suggest from photo**, and if it fails, the reason is in the API's log.
- **Model names change.** `claude-haiku-5-5` is the faster, lower-cost choice and `claude-opus-5-5` the most
  capable at the time of writing. Check Anthropic's model list and set `AI_MODEL` to a current one.
- **Cost.** Each suggestion is one billed request with one image. Two limits keep this in hand: at most
  3 suggestions per photo, and `AI_REQUESTS_PER_MINUTE` (default 10) per address.
- **Privacy.** A photo sent for a suggestion leaves your server and goes to Anthropic. If your customers'
  agreement or privacy notice needs to say so, update it before switching this on. The key stays on the
  server and is never sent to a browser.

## Using it

### AI suggestions (Engineer)

1. Add a photo to a question (camera or gallery). It must be uploaded, so this needs a connection.
2. Press **Suggest from photo**. With several photos, the newest is used.
3. A purple box shows the suggested answer in the checklist's own words, one or two sentences on what the
   AI saw, and how confident it is. If the photo is blurred, dark or shows something else, it says so.
4. Choose one:
   - **Accept**: the question is answered with the suggestion, and its description becomes the remark.
   - **Edit**: pick the answer yourself, change the remark, then **Save my answer**.
   - **Reject**: nothing changes.
5. When the AI cannot tell from the photo there is no **Accept**; answer the question yourself or take a
   better photo and use **Ask AI again**.

The reviewer sees each suggestion under its photo with what the engineer decided.

### Water quality (Engineer)

1. Start the inspection. A **Water quality** card appears on the inspection's page, under the checklist.
2. Type each reading. It is saved when you leave the field. Leave out a reading you did not take.
3. **Add picture** opens the camera or gallery for a photo of the meter or test kit. Tap the thumbnail to
   see it full size; **Replace** and **Remove picture** are there too.

Reviewers see the readings and pictures, read only. Readings can be changed until the inspection is submitted.

### Re-inspection

**Office (Super Admin, or the Admin who manages the project or booking)**

1. Open a **Completed** inspection and choose **Request re-inspection**.
2. Say what should be checked again. A new inspection opens, numbered after the first one:
   `B2B-000001-R1`, or `B2C01-R1` for a booking.
3. Assign an engineer to it with **Assign engineer** (any engineer on the project; it need not be the same one).
4. The first inspection shows **Re-inspection required** until the new one is completed or cancelled,
   then goes back to **Completed**.

**Engineer**

1. The re-inspection appears under **To start** with a **Re-inspection** tag. Open it and choose
   **Start re-inspection**. There are no spaces to set up: it begins with the same spaces and answers.
2. Open a space and choose **To re-check**. It lists the questions that had a defect last time. Each shows
   a **Last inspection** box with the earlier answer, remark and photos.
3. For each: choose **Satisfactory** if it is fixed, leave it if it is not, or pick another level if it
   changed. Add a remark and new photos as usual. You can also record a new defect anywhere.
4. The **Compared with** card on the inspection's page counts Fixed, Still open, Changed and New defect.
5. **Submit for review** as usual.

**Reviewer**

The **Compared with** card shows the rating then and now and every item with what was recorded each
time. Tap a count to see only those items. **Approve and complete** closes the re-inspection.

## Rules

- AI never changes an answer or a score. An answer changes only through the engineer's Accept or Edit,
  which is saved by the same code as any answer and recorded with who decided and when.
- Only the engineer the inspection is assigned to can ask for a suggestion or decide on one, and only
  while the inspection is in progress.
- Water readings do not affect the star rating. pH must be between 0 and 14 and no reading can be
  negative; these are checks against typing slips, not quality limits.
- A re-inspection can be requested only on a completed inspection, and only on the latest inspection of
  that home. One re-inspection can be open at a time.
- A re-inspection keeps the same spaces and checklist version as the inspection it follows, so the two
  can be compared question by question. Spaces cannot be added, renamed or removed in it.
- The earlier inspection is only read. Its answers, photos, rating and report stay as they were.
- The engineer on a re-inspection can see the earlier inspection's photos, even if a different engineer took them.
- Cancelling a re-inspection withdraws the request: the earlier inspection is Completed again. A cancelled
  re-inspection is not restored; request a new one. For a B2C booking, the booking and its date are not touched.
- While a re-inspection is open, the earlier inspection counts under **Re-inspection** on dashboards, not
  under Completed. Afterwards both count as completed inspections, each with its own rating.

## API

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /inspection-photos/:id/suggestion` | Assigned engineer | Ask the AI about one photo |
| `POST /ai-suggestions/:id/decision` | Assigned engineer | Accept, edit or reject |
| `GET /inspections/:id/water` | All roles, scoped | The four readings |
| `PUT /inspections/:id/water/:parameter` | Assigned engineer | Record or clear a value (`ph`, `tds`, `hardness`, `chlorine`) |
| `GET` / `PUT` / `DELETE /inspections/:id/water/:parameter/image` | Read: all roles, scoped. Write: assigned engineer | The reading's picture |
| `POST /inspections/:id/reinspection` | Super Admin, managing Admin | Request a re-inspection |
| `GET /inspections/:id/comparison` | All roles, scoped | A re-inspection beside the one before it |
| `GET /app-info` | All roles | Now also says whether AI suggestions are switched on |

## Check it

```bash
pnpm test        # includes the Claude connection against a stand-in
TEST_DATABASE_URL=postgresql://.../home_inspection_test pnpm test:e2e
```

`vision.provider.spec.ts` and `followup.e2e-spec.ts` belong to this module.

The screens were also checked in a real browser, as two engineers on phones and an Admin on a desktop:
suggest, accept, edit and reject; record readings with a picture; complete, request a re-inspection,
re-check the defects, compare and approve.

## What could not be checked here

- **The real Claude API**, as described above.
- **Suggestion quality.** How often the AI is right on real site photos can only be judged on your photos.
  Treat the first weeks as a trial and look at how often engineers accept, edit or reject.

## Not in this module

- Water readings and AI suggestions need a connection; they are not kept for later when offline.
- Suggestions are asked for one photo at a time, when the engineer chooses. Nothing is sent automatically.
- The PDF report (module 6) prints the water readings and the re-inspection comparison.
