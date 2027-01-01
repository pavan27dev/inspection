# Module 8: Hardening, Docker and deployment

## What it adds

- **Everything to run the app on one Linux server**: two Docker images (API, web), a Compose file that
  starts the database, the API, HTTPS and nightly backups, and one settings file to fill in.
- **HTTPS by itself**: the web container (Caddy) gets and renews the certificate for your domain.
- **Backups**: the database every night, kept for 14 days; a restore script; a script for uploaded files.
- **Activity log** screen (Super Admin): who did what and when, with filters.
- **Start-up checks**: in production the API refuses to start with a placeholder signing key, a plain
  `http://` address, insecure cookies or a well-known database password.
- **Request log**: one line per request, without search text or contents.
- **Rate limit as a setting** (`RATE_LIMIT_PER_MINUTE`, now 600 a minute per address; it was fixed at 300).
- **A load test tool** you run against your own server.
- A **CI workflow** for GitHub (`.github/workflows/ci.yml`), if you keep the code there.

## Decisions taken from your answers

| You said | What was built |
| --- | --- |
| One Linux server | Docker Compose with everything on that server |
| Domain: not given yet | One setting, `DOMAIN`, in `deploy/.env` |
| Keep the PostgreSQL queue | No Redis and no BullMQ. Reports, emails and reminders stay on the database queue from modules 6 and 7. |
| No SMS for now | Nothing changed. It can still be connected later. |

## What you need

1. **A Linux server** with Docker. Ubuntu 24.04 is a good choice. To start with: 2 CPUs, 4 GB of memory
   and 40 GB of disk. The API, the database and the browser that prints reports share that memory.
   This is a starting size, not a measured limit: run the load test below on your server before you rely on it.
2. **A domain or sub-domain** (for example `app.your-company.com`) with an **A record pointing to the
   server's address**. HTTPS cannot be issued until this is in place.
3. **Ports 80 and 443 open** to the internet on the server's firewall. No other port needs to be open;
   keep SSH limited to your own addresses if you can.

## Install, step by step

On the server:

```bash
# 1. Docker (skip if it is already installed)
curl -fsSL https://get.docker.com | sudo sh

# 2. The project. Copy the zip to the server and unpack it, for example into /opt
sudo mkdir -p /opt && cd /opt
sudo unzip ~/home-inspection-modules-1-to-8.zip
cd /opt/home-inspection

# 3. Settings
sudo cp deploy/.env.example deploy/.env
sudo nano deploy/.env
```

Fill in the lines marked REQUIRED:

| Setting | What to put |
| --- | --- |
| `DOMAIN` | Your address without `https://`, for example `app.your-company.com` |
| `POSTGRES_PASSWORD` | The output of `openssl rand -hex 24` (letters and digits only) |
| `JWT_ACCESS_SECRET` | The output of `openssl rand -base64 48 \| tr -d '\n=+/'` |
| `SEED_SUPER_ADMIN_NAME`, `_EMAIL`, `_PHONE`, `_PASSWORD` | The first Super Admin. The password must be at least 12 characters. |

Then:

```bash
# 4. Build and start (the first build takes several minutes)
sudo docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build

# 5. Watch it come up
sudo docker compose -f deploy/docker-compose.yml --env-file deploy/.env ps
sudo docker compose -f deploy/docker-compose.yml --env-file deploy/.env logs setup
```

`setup` should end with the checklist loaded and the Super Admin created; `api` and `web` should be
"running" and `api` "healthy". Open `https://your-domain` and sign in. The first visit can take up to
a minute while the certificate is issued.

After the first sign-in: change the Super Admin's password (bottom of the menu), then empty the four
`SEED_SUPER_ADMIN_` lines in `deploy/.env`. They are only used when no Super Admin exists.

Tip: to avoid typing the long command, add this line to `~/.bashrc`, then use `hi ps`, `hi logs api` and so on:

```bash
alias hi='sudo docker compose -f /opt/home-inspection/deploy/docker-compose.yml --env-file /opt/home-inspection/deploy/.env'
```

### If something does not start

| What you see | What it means |
| --- | --- |
| `Set POSTGRES_PASSWORD in deploy/.env` (or `JWT_ACCESS_SECRET`, `DOMAIN`) | That line is empty in `deploy/.env` |
| `setup` exits with "This configuration is not safe for production" | The message lists each problem and how to fix it |
| `setup` exits with "SEED_SUPER_ADMIN_... is required" | Fill in the four Super Admin lines for the first start |
| The browser warns about the certificate | The domain does not point to this server yet, or ports 80/443 are closed. `hi logs web` shows the reason. |
| The Report card says report creation is not set up | `hi logs api` shows why the browser could not start |

## Day to day

| Task | Command |
| --- | --- |
| Is everything running? | `hi ps` |
| API log (requests, reports, emails) | `hi logs -f api` |
| Stop / start | `hi stop` / `hi up -d` |
| Restart the API after changing `deploy/.env` | `hi up -d` |
| Back up the database now | `hi exec backup bash /usr/local/bin/backup.sh once` |

### Updating to a new version

```bash
cd /opt/home-inspection
hi exec backup bash /usr/local/bin/backup.sh once     # a backup first
# unpack the new zip over the folder; deploy/.env and deploy/backups are not in the zip and stay
hi up -d --build
```

The `setup` step applies any new database changes before the new API starts.

### Backups

- **Database**: every night (20:00 UTC, which is 01:30 in India) into `deploy/backups/`, one file per
  day, kept for 14 days. Change with `BACKUP_HOUR_UTC` and `BACKUP_KEEP_DAYS`.
- **Uploaded files** (photos, pictures, floor plans, logos, finished PDFs) are **not** in the database
  backup. Run `bash deploy/backup-files.sh` regularly; the script explains how to schedule it nightly.
  If you set `STORAGE_DRIVER=s3`, the files are in your bucket instead and this is not needed.
- **Copy the backups off the server.** A backup on the same disk does not survive losing the server.
  Copy `deploy/backups/` to another machine or to cloud storage every day (for example with `rclone` or `aws s3 sync`).

### Restoring

```bash
bash deploy/restore.sh deploy/backups/home-inspection-2026-12-08_2000.dump
```

It asks you to type RESTORE, stops the API, saves the database as it is now, puts the backup back and
starts everything again. Uploaded files are restored separately, by unpacking a `files-...tar.gz`
archive into the `home-inspection_storage` volume.

**Try a restore once before you depend on it**, on a second server or a spare day: a backup that has
never been restored is only a hope.

## Security: what is in place

| From the brief | How |
| --- | --- |
| Secure password hashing | bcrypt, cost 12. Passwords and hashes never appear in any response (tested across every list and record). |
| JWT access tokens, refresh token rotation | 15-minute access token; rotating refresh cookie; reuse of a stolen token ends every session of the account |
| Secure cookies | HTTPS-only, hidden from scripts, SameSite=Lax (checked in a real browser behind the proxy) |
| Role-based permissions, project-level restrictions | Checked in the API on every request; an out-of-scope record answers "not found". Tests try each crossing. |
| Input validation | Every request body and query is validated; uploads are checked by their real content, not their name |
| SQL injection protection | All queries are parameterised; a test types SQL into every search box |
| Rate limiting | Per address: 600 requests a minute, 10 sign-in attempts a minute (both settings) |
| HTTPS | Automatic certificate; HTTP redirects to HTTPS; browsers are told to always use HTTPS |
| Browser protections | Content security policy (scripts only from your own site), no framing by other sites, no content sniffing |
| Audit logs | Every sign-in and change is recorded; the Activity log screen shows them |
| Session management | Sign-out ends the session; a password change or reset ends all of the person's sessions; deactivation signs the person out everywhere |
| Safe start-up | The API will not start in production with unsafe settings |
| Least exposure | Only ports 80 and 443 are published. The database is not reachable from outside. The API runs as an ordinary user. |

Things only you can do: keep the server's system updated (`sudo apt update && sudo apt upgrade`),
limit who has SSH access, keep `deploy/.env` private, and copy backups off the server.

## The activity log

**Super Admin > Activity log.** Newest first: when, who (with their role), what in plain words, and the
address it came from. Filter by kind (sign-in and passwords, accounts, projects, bookings, inspections,
reports, checklist, settings), by the person's name or email, and by dates. A failed sign-in is shown
against the account it was tried on. Nothing in the log can be edited or deleted from the app.

## Load test

The brief says not to claim a capacity without testing, so the tool is included for you to run **on
your own server with your own data**:

```bash
LOAD_EMAIL=you@company.com LOAD_PASSWORD='your password' \
  node tools/load/load-test.mjs --url https://app.your-company.com --users 25 --seconds 60
```

It signs in once with a Super Admin or Admin account and then lets that many "people" open the usual
screens at the same time (inspection list, one inspection, its checklist, notifications, dashboard,
projects, reports, analytics), pausing about a second between screens. **It only reads; it changes nothing.**

How to read the result:

- **failed** should be 0.
- **typical ms** and **95% under ms** are how long an answer takes. Under 300 ms feels instant; above
  1,000 ms people notice.
- If requests are answered **429**, the rate limit stopped them: all the test's "people" come from one
  computer. Run the test against a test copy with `RATE_LIMIT_PER_MINUTE` raised, not against the live site.
- Raise `--users` step by step (10, 25, 50, 100) until answer times climb or failures appear. The step
  before that is what this server handles comfortably **for reading**. Engineers saving answers and
  uploading photos, and reports being printed, add load this tool does not create.

What was measured where this was built (2 CPUs, 7 GB memory, everything on one machine, through the
HTTPS proxy, with **only 12 inspections in the database**):

| People at once | Requests a second | Failed | Typical answer | 95% under |
| --- | --- | --- | --- | --- |
| 10 | 9.4 | 0 | 11 ms | 29 ms |
| 50 | 46.2 | 0 | 10 ms | 24 ms |

These figures show the tool works and that nothing is slow on a small database. **They are not a
capacity figure for your server**: a real database with thousands of inspections, a different
machine and a real network will give different numbers.

## Growing later

- **More API copies**: the report, email and reminder workers are built so several copies never do the
  same job twice. Uploaded files must then be in S3 (`STORAGE_DRIVER=s3`), since copies do not share a
  disk, and the rate limit counts per copy.
- **A managed database** (for example AWS RDS): remove the `db` service and point `DATABASE_URL` at it.
- **Redis and BullMQ** were left out by your choice. If report volume grows far beyond what one
  database queue handles, that is the point to add them.

## Settings added in this module

| Setting | Default | Meaning |
| --- | --- | --- |
| `RATE_LIMIT_PER_MINUTE` | `600` | Requests one address may make in a minute. Raise it if many staff share one office connection and see "Too many requests". |
| `REQUEST_LOG` | `on` | One log line per request. `off` silences it. |
| `REPORT_BROWSER_NO_SANDBOX` | set in the image | Lets the report browser start inside the container |

`GET /api/v1/health` answers whether the API and the database are up; `GET /api/v1/health/live`
answers whether the API process is running.

## Checked, and not checked

Checked here:

- 235 API tests and 79 unit tests pass from a clean copy, including new ones for the start-up checks, the
  activity log, response headers, password leaks, SQL typed into search boxes and the rate limit.
- **The real proxy settings**: the Caddy web server was run here with the delivered `Caddyfile`, in front
  of the API in production mode, over HTTPS. Four browser walkthroughs passed through it (97 checks:
  sign-in, engineer inspection with photos and offline notes, space pictures, reports, analytics,
  settings, email, activity log) with no content-security-policy violation.
- **Backup and restore**: the backup script made a real backup, it was restored into an empty database,
  and every table, index and number sequence matched.
- The Compose file was parsed by Docker Compose, including the messages for missing settings.
- The image's build steps were run one by one from a clean copy, and so was the first-start step that
  loads the checklist and creates the Super Admin, twice, to confirm it is safe to repeat.
- The load test tool was run at 10 and 50 people.

Not checked here, so please watch the first installation closely:

- **The Docker images were not built.** There is no Docker engine where this was made. Each build step
  was run by hand outside Docker, but the images themselves, the Chromium package inside the API image
  and the first start of the whole Compose stack have not been tried. If the build or `setup` fails,
  send me the output of `hi logs setup` and `hi logs api`.
- **A real certificate from Let's Encrypt.** HTTPS was tested with a local certificate.
- `restore.sh` and `backup-files.sh` as written (they call Docker). The backup and restore commands
  inside them were tested directly.
- The CI workflow has not run on GitHub.
- **The migration check** from the README ("Check the migrations on your machine") is still worth
  running once on the server: `hi run --rm setup ./node_modules/.bin/prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`.
  An empty result, or only the items the README lists as expected, means all is well.
- The notice from the database driver ("Calling client.query() when the client is already executing a
  query is deprecated") still appears in the API log. It comes from inside Prisma and nothing fails;
  it will go away with a later Prisma release.
