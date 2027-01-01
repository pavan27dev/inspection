# Module 3: Projects and bookings

## What it adds

- **B2B projects**: onboard a builder's project with its Admins, towers, floors, units and Engineers.
- **Project page**: summary, unit-by-unit inspection status, towers and units editor, team.
- **B2C projects**: book inspections for individual customers, numbered B2C01, B2C02 and so on.
- **Assignment**: give one or many inspections to an engineer, change the engineer, cancel, restore.
- **All inspections**: one searchable list of everything, and a details page per inspection.
- **Admin area**: Admins sign in to their own area and see only what is assigned to them.
- **Notifications**: people are told in the app when work is assigned to them or changes.

Upgrading an existing copy: see "Upgrading from an earlier zip" in the README. It adds one migration.

## Before you start

Create at least one Admin and one Engineer (module 2), and have each sign in once to set their own password.
Only active accounts can be put on a project or given an inspection.

## 1. Onboard a B2B project (Super Admin)

1. Open **B2B projects** and choose **Onboard project**.
2. **Project details**: name, type (Villa, Apartments, or Villa and apartments), address, 6-digit PIN code, city, state.
   Location is optional.
3. **Admins**: tick the Admins who will manage this project. Optional; you can add them later.
4. **Towers and units**: for each tower enter a name, the number of floors and the units per floor.
   Use **Add tower** for more. The total number of units is shown as you type.
5. **Engineers**: tick the engineers who may be given this project's inspections.
6. Choose **Create project**. Nothing is saved before this step.

What happens:

- The project gets the next code: PRJ-0001, PRJ-0002 and so on.
- Units are numbered by floor: 101, 102 on floor 1; 201, 202 on floor 2; 1201 on floor 12.
- **Every unit gets one inspection straight away**, with status Not assigned and a code like B2B-000001.
  This is why the dashboard and the project's tables fill in as soon as a project exists.
- The Admins and Engineers you ticked get a notification.

Limits: up to 50 towers, 100 floors per tower, 50 units per floor, and 5,000 units in one request.
A larger project is onboarded in parts: create it, then add the remaining towers from its page.

## 2. The project page

Open a project from the list. Four tabs:

| Tab | Use it to |
| --- | --- |
| **Overview** | See towers, units, completed inspections, average rating, the status split, and each engineer's workload on this project. |
| **Inspection status** | See every unit with its engineer, date, status and rating. Filter by tower, status or engineer; search by unit number. |
| **Towers and units** | See the building floor by floor. Each unit shows a coloured dot for its inspection status. |
| **Team** | See and change the Admins and Engineers on the project. |

### Change the structure (Super Admin)

On **Towers and units**:

- **Add tower**: name, floors, units per floor.
- **Rename**, **Add floor** (goes on top of the tower), **Delete tower** on each tower.
- **Add unit** and **Delete floor** on each floor.
- Select a unit to change its number, type (for example 2 BHK), bedrooms, bathrooms and size, or to delete it.

A tower, floor or unit can be deleted only while none of its inspections has been assigned, worked on
or cancelled. The message says how many are in the way. The same rule applies to deleting the whole
project: once work exists, set the project's status to **Archived** instead (**Edit details**).

### Change the team

- **Edit Admins** (Super Admin): tick who manages the project. Tick **Manage engineers** beside an Admin
  to let that Admin change the engineer team themselves.
- **Edit engineers** (Super Admin, or an Admin with that permission): tick who can be given inspections.

An engineer who still has open inspections on the project cannot be removed until those are given to
someone else. An Admin removed from a project loses access to it immediately.

## 3. Assign inspections

On a project's **Inspection status** tab:

1. Tick the units. The box in the header ticks every assignable unit on the page.
2. Choose **Assign engineer**.
3. Pick the engineer. The list shows the project's team with the number of inspections each has open.
4. Optionally set an inspection date and time. Leave both empty to keep existing dates.
5. Choose **Assign**.

For one unit, use **Assign** or **Change engineer** on its row. The same dialog opens from the B2C list,
the All inspections list and the inspection details page.

Rules:

- A B2B inspection can only go to an engineer on that project's team. A B2C booking can go to any active engineer.
- An engineer can be assigned or changed while the status is Not assigned or Assigned. Once work has
  started the engineer is fixed.
- A request is all or nothing: if one selected inspection cannot be assigned, none are, and the message names it.
- Each inspection has exactly one current engineer. Earlier engineers stay in its **Assignment history**.
- The new engineer is notified (one notification for a batch); the previous engineer is told it moved.
- Inspections from different projects cannot be assigned together, because each project has its own team.

## 4. B2C bookings

Open **B2C projects**. The top row counts total bookings, pending, in progress, completed, and how many
engineers currently hold one.

### Create a booking

1. Choose **New booking**.
2. **Customer**: name and phone number; email is optional.
3. **Property**: address, city, state, PIN code, property type (1 BHK, 2 BHK, 3 BHK, 3 BHK+, Villa) and
   size in sq ft. Flat number, society, locality and landmark are optional.
4. **Inspection**: date and time.
5. Super Admins can also choose **Managed by**: the Admin who will see and handle this booking.
6. Choose **Create booking**.

The booking gets the next number (B2C01, B2C02, ... B2C99, B2C100) and its inspection carries the same code.

Rules:

- **No duplicates.** The same phone number, the same address and flat, and the same date cannot be booked
  twice while the first booking is active. Addresses are compared ignoring capitals, spaces and punctuation.
  A different day, a different flat, or a cancelled earlier booking is allowed.
- **Returning customers** are recognised by phone number and keep one customer record.
- The date must be today or later, in the business timezone (`APP_TIMEZONE`, default Asia/Kolkata).
- A booking made by an Admin belongs to that Admin. A booking made by a Super Admin with nobody chosen
  under **Managed by** is visible to Super Admins only.

### Work with a booking

| Action | Effect |
| --- | --- |
| **Assign** / **Change engineer** | As in section 3 |
| **Edit** | Change any detail until the engineer starts. Changing the date or time moves the inspection and notifies the engineer. |
| **Cancel** | Releases and notifies the engineer. The customer can then book the same slot again. |
| **Restore** | Brings a cancelled booking back as Not assigned |

## 5. All inspections and inspection details

**All inspections** lists every unit inspection and booking you may see, newest first. Search by code,
project, unit, customer or phone; filter by B2B or B2C, status, and inspection date range. The filters
are kept in the address bar.

Open a code to see the property, the customer (B2C), schedule, engineer and contact, and the assignment
history, with buttons for whatever you may do: assign, edit the booking, cancel or restore.

The checklist and ratings appear on this page from module 4; photos and water quality readings follow.

## 6. The Admin area

An Admin who signs in lands on **B2B projects** in their own area (`/admin`), with four menu items:
B2B projects, B2C projects, All inspections, Notifications.

| An Admin can | An Admin cannot |
| --- | --- |
| See the projects they are assigned to, with all four tabs | See any other project (it reports "not available") |
| Assign and change engineers, cancel and restore inspections on those projects | Create, edit or delete projects, towers, floors or units |
| Change the engineer team, if the Super Admin allowed it | Change which Admins are on a project |
| Create, edit, assign and cancel their own B2C bookings | See bookings that belong to another Admin or to nobody |

These limits are applied by the API on every request, not by hiding buttons.

Engineers have their own area from module 4. The API returns an engineer only the inspections
assigned to them at that moment.

## 7. Notifications

**Notifications** shows the latest 50, newest first, with unread ones in bold and a count in the menu. Selecting one
opens the project or inspection it is about and marks it read. **Mark all as read** clears the count.

| Sent when | To |
| --- | --- |
| Added to a project | That Admin or Engineer |
| Inspection assigned | The engineer |
| Inspection given to someone else | The previous engineer |
| Inspection cancelled | Its engineer |
| Booking date or time changed | Its engineer |
| Booking handed to an Admin | That Admin |

These are in-app only. Email, SMS and push are part of module 7.

## API

All paths start with `/api/v1`. Shapes are in Swagger at http://localhost:4000/api/docs.

| Method and path | Who | Purpose |
| --- | --- | --- |
| `GET /b2b/projects?q=&status=&page=` | Super Admin, Admin | List |
| `POST /b2b/projects` | Super Admin | Onboard |
| `GET /b2b/projects/:id` | Super Admin, Admin | Details and team |
| `PUT /b2b/projects/:id` | Super Admin | Edit details or status |
| `DELETE /b2b/projects/:id` | Super Admin | Delete (no history only) |
| `GET /b2b/projects/:id/summary` | Super Admin, Admin | Counts and workload |
| `GET /b2b/projects/:id/structure` | Super Admin, Admin | Towers, floors, units |
| `PUT /b2b/projects/:id/admins` | Super Admin | Replace Admins |
| `PUT /b2b/projects/:id/engineers` | Super Admin, permitted Admin | Replace Engineers |
| `POST /b2b/projects/:id/towers` | Super Admin | Add tower |
| `PUT` / `DELETE /b2b/towers/:id`, `POST /b2b/towers/:id/floors` | Super Admin | Rename, delete, add floor |
| `DELETE /b2b/floors/:id`, `POST /b2b/floors/:id/units` | Super Admin | Delete floor, add unit |
| `PUT` / `DELETE /b2b/units/:id` | Super Admin | Edit or delete unit |
| `GET /b2c/dashboard` | Super Admin, Admin | B2C counts |
| `POST /b2c/bookings` | Super Admin, Admin | Create booking |
| `GET` / `PUT /b2c/bookings/:id` | Super Admin, Admin | Read or edit booking |
| `GET /inspections?source=&status=&projectId=&towerId=&engineerId=&from=&to=&q=` | All roles, scoped | List |
| `GET /inspections/:id` | All roles, scoped | Details |
| `GET /inspections/assignable-engineers?projectId=` | Super Admin, Admin | Who can take the work |
| `POST /inspections/assign` | Super Admin, Admin | Assign or change engineer |
| `POST /inspections/:id/cancel`, `/restore` | Super Admin, Admin | Cancel, restore |
| `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` | All roles | Own notifications |
| `GET /lookups/admins`, `GET /lookups/engineers` | Super Admin; Super Admin and Admin | People pickers |

## Check it

```bash
TEST_DATABASE_URL=postgresql://.../home_inspection_test pnpm test:e2e
```

`projects.e2e-spec.ts`, `bookings.e2e-spec.ts` and `inspections.e2e-spec.ts` belong to this module.
They include: an Admin reaching another Admin's project or booking, an Engineer reaching another
Engineer's inspection, two people assigning the same units at once, and four identical bookings sent
at the same moment (one succeeds).

## Not in this module

- Project logo and booking floor plan uploads arrived with module 4; see the module 4 guide.
- Engineer screens, starting an inspection, checklist and scores (module 4).
- Re-inspection requests (module 5), reports (module 6), the Admin's own dashboard and analytics (module 7).
- Bulk import of units from a spreadsheet. Units are generated from floors and units per floor, then edited.
