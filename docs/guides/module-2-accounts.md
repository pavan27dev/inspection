# Module 2: Admin and Engineer accounts

## What it adds

The Super Admin creates and manages the people who use the system. Nobody can register themselves.

## Add a person

1. Sign in as a Super Admin.
2. Open **Admin users** (for Admins) or **Employee users** (for Engineers).
3. Choose **Add Admin** or **Add engineer**.
4. Enter the full name, email address and mobile number.
5. Type a temporary password of at least 10 characters, or choose **Generate**.
6. Choose **Create account**. The sign-in details are shown once. Use **Copy sign-in details** and pass them to the person.

The password is stored only as a hash and cannot be shown again. If it is lost, use **Reset password**.

## The person's first sign-in

1. They sign in with their email or mobile number and the temporary password.
2. They are taken straight to **Set your own password**. Until they do, every other screen and every
   API route is closed to them.
3. After that they reach their own area: Admins the Admin area (module 3), Engineers their
   inspections (module 4).

## Day-to-day actions

| Action | Where | Effect |
| --- | --- | --- |
| Search | Search box | Matches name, email or mobile number, however the number is spaced |
| Filter | All, Active, Deactivated | Kept in the address bar |
| Edit | Row, **Edit** | Change name, email or mobile. Email and mobile must be unique across all accounts. |
| Reset password | Row, **Reset password** | Sets a new temporary password and signs the person out everywhere |
| Deactivate | Row, **Deactivate** | Blocks sign-in at once and ends their sessions. Nothing is deleted. |
| Activate | Row, **Activate** | Restores sign-in |
| Change your own password | Bottom of the menu, **Change password** | Signs out your other devices |

A badge **Temporary password** shows who has not yet set their own.

## Rules

- Mobile numbers are stored in international form. A 10-digit number gets `DEFAULT_PHONE_COUNTRY_CODE` (+91 by default).
- The Admin pages can only reach Admin accounts and the Engineer pages only Engineer accounts. Neither can touch a Super Admin.
- A deactivated person keeps their history: past assignments and reports still show their name.

## API

Replace `admins` with `engineers` for Engineers. All require a Super Admin.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/super-admin/admins?q=&status=&page=` | List |
| `POST /api/v1/super-admin/admins` | Create with a temporary password |
| `GET /api/v1/super-admin/admins/:id` | One account |
| `PUT /api/v1/super-admin/admins/:id` | Edit |
| `PATCH /api/v1/super-admin/admins/:id/status` | Activate or deactivate |
| `POST /api/v1/super-admin/admins/:id/reset-password` | New temporary password |
| `POST /api/v1/auth/change-password` | Change your own password (any role) |

## Check it

`users.e2e-spec.ts` covers creation, uniqueness, the temporary-password lock, deactivation and role separation.

## Not in this module

Invitations and forgot password by email (module 7). More than one Super Admin is created by running
the seed on an empty database only; adding Super Admins from the screen is not built.
