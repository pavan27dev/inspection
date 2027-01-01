#!/usr/bin/env bash
# Database backups.
#
#   backup.sh once   make one backup now
#   backup.sh loop   make one every day at BACKUP_HOUR_UTC (this is what the backup container runs)
#
# Each backup is one file, /backups/home-inspection-YYYY-MM-DD_HHMM.dump, in PostgreSQL's own
# compressed format. Backups older than BACKUP_KEEP_DAYS are removed. A backup is written under a
# temporary name first, so a half-written file is never mistaken for a good one.
# Connection details come from the usual PG* variables.
set -euo pipefail

DIR="${BACKUP_DIR:-/backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
HOUR="${BACKUP_HOUR_UTC:-20}"

backup_once() {
  mkdir -p "$DIR"
  local name="home-inspection-$(date -u +%Y-%m-%d_%H%M).dump"
  if pg_dump --format=custom --no-owner --no-privileges --file="$DIR/.$name.part"; then
    mv "$DIR/.$name.part" "$DIR/$name"
    echo "$(date -u +%FT%TZ) backup written: $name ($(du -h "$DIR/$name" | cut -f1))"
  else
    rm -f "$DIR/.$name.part"
    echo "$(date -u +%FT%TZ) BACKUP FAILED" >&2
    return 1
  fi
  find "$DIR" -maxdepth 1 -name 'home-inspection-*.dump' -mtime "+$KEEP" -print -delete | sed 's/^/removed old backup: /'
}

case "${1:-once}" in
  once)
    backup_once
    ;;
  loop)
    echo "Backups every day at ${HOUR}:00 UTC into $DIR, kept for $KEEP days."
    last=""
    while true; do
      today="$(date -u +%F)"
      if [ "$(date -u +%-H)" -ge "$HOUR" ] && [ "$last" != "$today" ]; then
        # A failed backup is tried again an hour later, not a day later.
        if backup_once; then last="$today"; else sleep 3600; continue; fi
      fi
      sleep 300
    done
    ;;
  *)
    echo "Usage: backup.sh once|loop" >&2
    exit 2
    ;;
esac
