#!/usr/bin/env bash
# Saves the uploaded files (photos, space pictures, floor plans, logos, finished reports) into
# deploy/backups as one archive. The nightly database backup does NOT contain these files: a
# restored database without them shows inspections whose pictures are missing.
#
# Run it on the server, from the project folder, as often as you can afford to lose pictures:
#   bash deploy/backup-files.sh
# To run it every night at 02:30, add this line with "crontab -e" (use the real folder):
#   30 2 * * * cd /opt/home-inspection && bash deploy/backup-files.sh >> deploy/backups/files.log 2>&1
#
# Not needed when STORAGE_DRIVER=s3: the files are then in your S3 bucket.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
KEEP="${FILES_BACKUP_KEEP:-3}"
NAME="files-$(date -u +%Y-%m-%d_%H%M).tar.gz"
mkdir -p "$HERE/backups"

docker run --rm \
  -v home-inspection_storage:/data:ro \
  -v "$HERE/backups":/backups \
  alpine:3 sh -c "tar czf /backups/.$NAME.part -C /data . && mv /backups/.$NAME.part /backups/$NAME"
echo "$(date -u +%FT%TZ) files saved: $NAME ($(du -h "$HERE/backups/$NAME" | cut -f1))"

# Keep only the newest few: these archives are as large as everything uploaded so far.
ls -1t "$HERE"/backups/files-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f "$old"
  echo "removed old archive: $(basename "$old")"
done
