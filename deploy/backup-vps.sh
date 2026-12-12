#!/usr/bin/env bash
# Nightly RajWorthman database backup into the site's backups/ folder, keeping 14 days.
# Installed as /var/www/rajworthman.abhitcare.cloud/server/backup.sh and run by /etc/cron.d/site-backups.
# Restore: sudo -u postgres pg_restore -d rajworthman_db --clean <file>.dump
set -euo pipefail
umask 077
SITE=/var/www/rajworthman.abhitcare.cloud
OUT=$SITE/backups/db-$(date +%F).dump
sudo -u postgres pg_dump -Fc rajworthman_db > "$OUT"
find "$SITE/backups" -name 'db-*.dump' -mtime +14 -delete
echo "$(date -Is) rajworthman_db -> $OUT ($(du -h "$OUT" | cut -f1))"
