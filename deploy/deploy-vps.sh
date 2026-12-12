#!/usr/bin/env bash
# RajWorthman deploy on the VPS (187.77.178.120): builds GitHub main and puts it live. Run by the GitHub workflow
# (.github/workflows/deploy.yml), whose SSH key can run nothing but this script (see /root/.ssh/authorized_keys),
# or by hand:  /var/www/rajworthman.abhitcare.cloud/server/deploy.sh
# Touches only RajWorthman files, its database and its PM2 app.
#
# Site folder (everything RajWorthman needs, so the whole folder can be moved to another server):
#   /var/www/rajworthman.abhitcare.cloud/
#     app/        a build of GitHub main; replaced on every deploy (previous release kept as app.prev/)
#     data/       uploads/ (driver documents) and downloads/ (APKs); kept across deploys
#     .env        backend settings and secrets; app/backend/.env is a link to it
#     repo.git/   copy of the GitHub repo that releases are built from (made again if missing)
#     server/     nginx.conf, pm2.config.cjs, deploy.sh (this file), backup.sh
#     backups/    database dumps (nightly db-*.dump and pre-deploy-*.dump before each deploy)
#
# The app runs as the system user rajworthman. APKs are not in git: upload RajWorthman-v<version>.apk to
# /root/rw-deploy and the next deploy of that version publishes it, also as RajWorthman-latest.apk.
set -Eeuo pipefail
SITE=/var/www/rajworthman.abhitcare.cloud
LIVE=$SITE/app
NEW=$SITE/app.new
PREV=$SITE/app.prev
REPO=$SITE/repo.git
PKG=/root/rw-deploy
U=rajworthman
NAME=client-demo-api
export PATH=$PATH:/usr/local/bin:/usr/bin
exec > >(tee -a /var/log/rajworthman-deploy.log) 2>&1

exec 9>/var/lock/rajworthman-deploy.lock
flock -w 1200 9 || { echo "another deploy is still running"; exit 1; }

[ -d "$REPO" ] || git clone -q --bare https://github.com/Abhit-dm/raj.git "$REPO"
git -C "$REPO" fetch -q origin +refs/heads/main:refs/heads/main
NEXT=$(git -C "$REPO" rev-parse main)
CUR=$(cat "$LIVE/.deployed-commit" 2>/dev/null || echo none)
echo "$(date -Is) deploy: ${CUR:0:7} -> ${NEXT:0:7}"
if [ "$CUR" = "$NEXT" ]; then echo "already up to date, nothing to deploy"; exit 0; fi

# Only docs or deploy files changed since the live build: nothing to rebuild or restart.
if [ "$CUR" != none ] && git -C "$REPO" cat-file -e "$CUR^{commit}" 2>/dev/null; then
  CHANGED=$(git -C "$REPO" diff --name-only "$CUR" "$NEXT" | grep -vE '^(deploy/|\.github/)|\.md$' || true)
  if [ -z "$CHANGED" ]; then
    echo "$NEXT" > "$LIVE/.deployed-commit"
    echo "$(date -Is) only docs/deploy files changed, live build now counts as ${NEXT:0:7}, no restart"
    exit 0
  fi
fi

VER=$(git -C "$REPO" show "$NEXT:frontend/package.json" | python3 -c 'import json, sys; print(json.load(sys.stdin)["version"])')
TS=$(date +%Y%m%d-%H%M%S)
DUMP=$SITE/backups/pre-deploy-$TS-v$VER-${NEXT:0:7}.dump

# A failure before the switch leaves the live site as it is.
trap 'echo "$(date -Is) BUILD FAILED, live site unchanged (logs in /tmp/rw-*.log)"; rm -rf "$NEW"' ERR

echo "== 1. database backup"
( umask 077; sudo -u postgres pg_dump -Fc rajworthman_db > "$DUMP" )
find "$SITE/backups" -name 'pre-deploy-*.dump' -mtime +14 -delete
echo "saved $DUMP"

echo "== 2. unpack v$VER (${NEXT:0:7}) and link it to the site's settings and data"
rm -rf "$NEW" && mkdir -p "$NEW"
git -C "$REPO" archive "$NEXT" | tar -x -C "$NEW"
grep -q '^OTP_TEST_MODE' "$SITE/.env" || printf '\nOTP_TEST_MODE="true"\nOTP_TEST_CODE="1234"\n' >> "$SITE/.env"
grep -q '^PUBLIC_APP_URL' "$SITE/.env" || printf '\n# PhonePe return page base. Fill PHONEPE_* keys to enable online payment.\nPUBLIC_APP_URL="http://187.77.178.120:8080"\nPHONEPE_ENV="SANDBOX"\n' >> "$SITE/.env"
chmod 600 "$SITE/.env"
mkdir -p "$SITE/data/uploads" "$SITE/data/downloads"
rm -rf "$NEW/backend/uploads" "$NEW/backend/downloads"
ln -s ../../.env "$NEW/backend/.env"
ln -s ../../data/uploads "$NEW/backend/uploads"
ln -s ../../data/downloads "$NEW/backend/downloads"
APK=""
if [ -f "$PKG/RajWorthman-v$VER.apk" ]; then
  cp "$PKG/RajWorthman-v$VER.apk" "$SITE/data/downloads/RajWorthman-v$VER.apk"
  APK=$SITE/data/downloads/RajWorthman-v$VER.apk
  echo "APK v$VER found in $PKG"
fi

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
npx prisma migrate deploy 2>&1 | tail -4
trap - ERR

echo "== 6. switch to the new release (keeps one previous release)"
echo "$NEXT" > "$NEW/.deployed-commit"
chown -R "$U:$U" "$NEW" "$SITE/data"
cd "$SITE"
rm -rf "$PREV"
mv "$LIVE" "$PREV"
mv "$NEW" "$LIVE"
pm2 restart "$NAME" > /dev/null

echo "== 7. health check"
ok=0
for _ in $(seq 1 30); do
  if curl -fs -m 5 http://127.0.0.1:3001/api/health > /dev/null 2>&1 \
    && curl -fs -m 5 http://127.0.0.1:8080/ > /dev/null 2>&1 \
    && curl -fs -m 10 https://rajworthman.abhitcare.cloud/api/health > /dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "$ok" = 1 ]; then
  [ -n "$APK" ] && cp "$APK" "$SITE/data/downloads/RajWorthman-latest.apk" && chown "$U:$U" "$SITE/data/downloads/RajWorthman-latest.apk"
  echo "$(date -Is) deployed v$VER (${NEXT:0:7}); previous release kept at $PREV"
else
  echo "$(date -Is) HEALTH CHECK FAILED - going back to the previous release (DB backup: $DUMP)"
  mv "$LIVE" "$SITE/app.failed-$TS"
  mv "$PREV" "$LIVE"
  pm2 restart "$NAME" > /dev/null
  exit 1
fi
