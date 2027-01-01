#!/usr/bin/env bash
# Puts the database back from a backup file. EVERYTHING in the database now is replaced.
#
# Run it on the server, from the project folder, with the app stopped for visitors:
#   bash deploy/restore.sh deploy/backups/home-inspection-2026-12-08_2000.dump
set -euo pipefail

FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "Usage: bash deploy/restore.sh <backup file>" >&2
  echo "Backups are in deploy/backups:" >&2
  ls -1 "$(dirname "$0")/backups" 2>/dev/null >&2 || true
  exit 2
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE=(docker compose -f "$HERE/docker-compose.yml" --env-file "$HERE/.env")

echo "This replaces the whole database with: $FILE"
read -r -p "Type RESTORE to go on: " answer
[ "$answer" = "RESTORE" ] || { echo "Nothing was changed."; exit 1; }

echo "Stopping the API so nothing is written during the restore..."
"${COMPOSE[@]}" stop api
echo "Saving the database as it is now, in case this restore was a mistake..."
"${COMPOSE[@]}" exec -T backup bash /usr/local/bin/backup.sh once
echo "Restoring..."
"${COMPOSE[@]}" exec -T backup bash -c 'pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --dbname="$PGDATABASE"' < "$FILE"
echo "Starting the API again (the setup step brings an older backup up to date)..."
"${COMPOSE[@]}" up -d
echo "Done. Sign in and check a recent inspection."
