#!/usr/bin/env bash
# RajWorthman deploy on the VPS (187.77.178.120). Touches only RajWorthman files, its database and its PM2 app.
#
# Site folder (everything RajWorthman needs, so the whole folder can be moved to another server):
#   /var/www/rajworthman.abhitcare.cloud/
#     app/        code from this repo; replaced on every deploy (previous release kept as app.prev/)
#     data/       uploads/ (driver documents) and downloads/ (APKs); kept across deploys
#     .env        backend settings and secrets; app/backend/.env is a link to it
#     server/     nginx.conf, pm2.config.cjs, deploy.sh (this file), backup.sh
#     backups/    database dumps (nightly db-*.dump and pre-v*.dump before each deploy)
#
# Usage: upload rw-<version>.tar.gz (git archive, without release/) and RajWorthman-v<version>.apk
#        to /root/rw-deploy, then run:  /var/www/rajworthman.abhitcare.cloud/server/deploy.sh <version>
set -euo pipefail
VER=${1:?usage: deploy.sh <version>}
TS=$(date +%Y%m%d-%H%M%S)
SITE=/var/www/rajworthman.abhitcare.cloud
LIVE=$SITE/app
NEW=$SITE/app.new
PREV=$SITE/app.prev
PKG=/root/rw-deploy

echo "== 1. database backup"
sudo -u postgres pg_dump -Fc rajworthman_db > "$SITE/backups/pre-v$VER-$TS.dump"
ls -la "$SITE/backups/pre-v$VER-$TS.dump"

echo "== 2. unpack new release and link it to the site's settings and data"
rm -rf "$NEW" && mkdir -p "$NEW"
tar -xzf "$PKG/rw-$VER.tar.gz" -C "$NEW"
grep -q '^OTP_TEST_MODE' "$SITE/.env" || printf '\nOTP_TEST_MODE="true"\nOTP_TEST_CODE="1234"\n' >> "$SITE/.env"
grep -q '^PUBLIC_APP_URL' "$SITE/.env" || printf '\n# PhonePe return page base. Fill PHONEPE_* keys to enable online payment.\nPUBLIC_APP_URL="http://187.77.178.120:8080"\nPHONEPE_ENV="SANDBOX"\n' >> "$SITE/.env"
chmod 600 "$SITE/.env"
mkdir -p "$SITE/data/uploads" "$SITE/data/downloads"
rm -rf "$NEW/backend/uploads" "$NEW/backend/downloads"
ln -s ../../.env "$NEW/backend/.env"
ln -s ../../data/uploads "$NEW/backend/uploads"
ln -s ../../data/downloads "$NEW/backend/downloads"
cp "$PKG/RajWorthman-v$VER.apk" "$SITE/data/downloads/RajWorthman-v$VER.apk"

echo "== 3. backend build"
cd "$NEW/backend"
npm ci --no-audit --no-fund > /tmp/rw-npm-be.log 2>&1
npx prisma generate > /tmp/rw-prisma.log 2>&1
npm run build > /tmp/rw-build-be.log 2>&1
echo "backend built"

echo "== 4. frontend build"
cd "$NEW/frontend"
echo "VITE_API_URL=/api" > .env
npm ci --no-audit --no-fund > /tmp/rw-npm-fe.log 2>&1
npm run build > /tmp/rw-build-fe.log 2>&1
test -f dist/index.html
echo "frontend built"

echo "== 5. database migrations"
cd "$NEW/backend"
npx prisma migrate deploy 2>&1 | tail -6

echo "== 6. switch to new release (keeps one previous release)"
cd "$SITE"
rm -rf "$PREV"
mv "$LIVE" "$PREV"
mv "$NEW" "$LIVE"
pm2 restart client-demo-api --update-env > /dev/null
sleep 5

echo "== 7. health check"
if curl -fsS http://127.0.0.1:3001/api/health > /dev/null \
  && curl -fsS http://127.0.0.1:8080/ > /dev/null \
  && curl -fsS https://rajworthman.abhitcare.cloud/api/health > /dev/null; then
  cp "$SITE/data/downloads/RajWorthman-v$VER.apk" "$SITE/data/downloads/RajWorthman-latest.apk"
  pm2 save > /dev/null
  echo "LIVE OK  (previous release kept at $PREV)"
else
  echo "HEALTH CHECK FAILED - rolling back code (DB backup: $SITE/backups/pre-v$VER-$TS.dump)"
  mv "$LIVE" "$SITE/app.failed-$TS"
  mv "$PREV" "$LIVE"
  pm2 restart client-demo-api --update-env > /dev/null
  exit 1
fi
