# Deploying RajWorthman on a VPS

Tested target: **Ubuntu 22.04 / 24.04**, run as a sudo user.

### This demo server

| | |
|---|---|
| Server IP | `187.77.178.120` |
| RajWorthman URL | **`https://rajworthman.abhitcare.cloud`** (website + app download) |
| API used by the website | `https://rajworthman.abhitcare.cloud/api` |
| Old address | `http://187.77.178.120:8080`, kept because the v0.0.3 APK calls `http://187.77.178.120:8080/api` |
| Site folder | `/var/www/rajworthman.abhitcare.cloud` (layout below) |

> ⚠️ This server also hosts abhitcare.cloud, navrangtyres.com and king777.uk. Each has its own folder in
> `/var/www` and its own nginx file. **Don't edit another site's folder, nginx config, PM2 app or database.**
> `/var/www/SITES.md` on the server lists them all.

### Site folder layout

Everything RajWorthman needs is in one folder, so moving to another server means copying it (section 7):

```
/var/www/rajworthman.abhitcare.cloud/
├── app/        a build of GitHub main; replaced on every deploy (previous release kept as app.prev/)
├── data/
│   ├── uploads/    driver documents          (app/backend/uploads is a link to this)
│   └── downloads/  APKs for the website      (app/backend/downloads is a link to this)
├── .env        backend settings and secrets (app/backend/.env is a link to this)
├── repo.git/   copy of the GitHub repo that deploy.sh builds from (made again if missing)
├── server/
│   ├── nginx.conf       live nginx site (from deploy/nginx-rajworthman.conf + certbot's SSL lines)
│   ├── pm2.config.cjs   PM2 app client-demo-api, run as the system user rajworthman
│   ├── deploy.sh        from deploy/deploy-vps.sh
│   ├── backup.sh        from deploy/backup-vps.sh
│   └── README.md
└── backups/    db-YYYY-MM-DD.dump (nightly) and pre-deploy-*.dump (before each deploy), 14 days each
```

`app/`, `data/` and `.env` belong to the system user `rajworthman` (no login shell); the API runs as that user:

```bash
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin rajworthman
```

Replace `CHANGE_ME_STRONG_DB_PASSWORD` everywhere with the output of `openssl rand -base64 24`.

---

## 1. PostgreSQL

### 1.1 Install

```bash
sudo apt update
sudo apt install -y postgresql postgresql-contrib
sudo systemctl enable --now postgresql
psql --version
```

### 1.2 Create the database and app user

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE rajworthman WITH LOGIN PASSWORD 'CHANGE_ME_STRONG_DB_PASSWORD';
CREATE DATABASE rajworthman_db OWNER rajworthman ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE rajworthman_db FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE rajworthman_db TO rajworthman;
\c rajworthman_db
ALTER SCHEMA public OWNER TO rajworthman;
GRANT ALL ON SCHEMA public TO rajworthman;
SQL
```

Check that it works:

```bash
psql "postgresql://rajworthman:CHANGE_ME_STRONG_DB_PASSWORD@localhost:5432/rajworthman_db" -c "SELECT current_user, current_database();"
```

### 1.3 Keep the database private

PostgreSQL on Ubuntu listens only on `localhost` by default, which is what we want: the API runs on the same server. Confirm it:

```bash
sudo -u postgres psql -c "SHOW listen_addresses;"   # should be: localhost
```

### 1.4 Create the tables

**Option A (recommended): Prisma migrations**, run from the backend folder after step 3:

```bash
cd /var/www/rajworthman.abhitcare.cloud/app/backend
npx prisma migrate deploy
```

**Option B: plain SQL.** `deploy/schema.sql` creates all 15 tables, the enums and the indexes:

```bash
psql "postgresql://rajworthman:CHANGE_ME_STRONG_DB_PASSWORD@localhost:5432/rajworthman_db" -f deploy/schema.sql
# Tell Prisma the schema is already applied, so future `migrate deploy` runs don't recreate it:
cd /var/www/rajworthman.abhitcare.cloud/app/backend && npx prisma migrate resolve --applied 20261120121138_init
```

### 1.5 Nightly backups

`server/backup.sh` dumps `rajworthman_db` into `backups/db-YYYY-MM-DD.dump` and keeps 14 days.
One cron file runs the `server/backup.sh` of every site on the server:

```bash
cat /etc/cron.d/site-backups
# 30 2 * * * root for s in /var/www/*/server/backup.sh; do [ -x "$s" ] && "$s"; done >> /var/log/site-backups.log 2>&1
# Restore: sudo -u postgres pg_restore -d rajworthman_db --clean /var/www/rajworthman.abhitcare.cloud/backups/db-YYYY-MM-DD.dump
```

---

## 2. Node.js, PM2 and Nginx

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs nginx git certbot python3-certbot-nginx
sudo npm install -g pm2
```

## 3. First install

```bash
SITE=/var/www/rajworthman.abhitcare.cloud
sudo mkdir -p $SITE/data/uploads $SITE/data/downloads $SITE/server $SITE/backups
sudo git clone https://github.com/Abhit-dm/raj.git $SITE/app
sudo cp $SITE/app/deploy/deploy-vps.sh $SITE/server/deploy.sh
sudo cp $SITE/app/deploy/backup-vps.sh $SITE/server/backup.sh
sudo chmod 700 $SITE/server/deploy.sh $SITE/server/backup.sh $SITE/backups
```

### 3.1 Backend

```bash
cd $SITE
sudo cp app/backend/.env.example .env && sudo chmod 600 .env
sudo nano .env
```

Set at least:

```env
DATABASE_URL="postgresql://rajworthman:CHANGE_ME_STRONG_DB_PASSWORD@localhost:5432/rajworthman_db"
JWT_SECRET="<openssl rand -hex 48>"
JWT_REFRESH_SECRET="<a different openssl rand -hex 48>"
ADMIN_SETUP_SECRET="<openssl rand -hex 24>"
NODE_ENV="production"
PORT=3001
CORS_ORIGIN="https://rajworthman.abhitcare.cloud,http://187.77.178.120:8080,http://localhost,capacitor://localhost"
```

Link the app to the site's settings and files, then build:

```bash
cd $SITE/app/backend
rm -rf uploads downloads
ln -s ../../.env .env
ln -s ../../data/uploads uploads
ln -s ../../data/downloads downloads
npm ci
npx prisma generate
npx prisma migrate deploy        # creates the tables (section 1.4)
npm run build
cat > $SITE/server/pm2.config.cjs <<'EOF'
module.exports = {
  apps: [{ name: "client-demo-api", cwd: "/var/www/rajworthman.abhitcare.cloud/app/backend", script: "dist/server.js",
           uid: "rajworthman", gid: "rajworthman",
           env: { HOME: "/var/www/rajworthman.abhitcare.cloud", USER: "rajworthman" } }],
};
EOF
chown -R rajworthman:rajworthman $SITE/app $SITE/data $SITE/.env
pm2 start $SITE/server/pm2.config.cjs
pm2 save && pm2 startup          # run the command it prints, so the API restarts on reboot
curl http://localhost:3001/api/health
```

### 3.2 Frontend (website)

```bash
cd $SITE/app/frontend
echo "VITE_API_URL=/api" > .env
npm ci
npm run build                    # output: app/frontend/dist
```

### 3.3 Put the Android app on the server (the "Download App" button)

The website downloads the app from `/downloads/RajWorthman-latest.apk`, served from `data/downloads`:

```bash
scp release/RajWorthman-v0.0.3.apk root@187.77.178.120:/var/www/rajworthman.abhitcare.cloud/data/downloads/RajWorthman-latest.apk
```

> The APKs in `release/` up to v0.0.3 call `http://187.77.178.120:8080/api` (`frontend/.env.android`).
> To move the app to HTTPS, set `VITE_API_URL=https://rajworthman.abhitcare.cloud/api` there, run `npm run apk`
> in `frontend`, and ship the new APK. Port 8080 can be closed once no installed APK uses it.

## 4. Nginx and HTTPS

```bash
sudo cp $SITE/app/deploy/nginx-rajworthman.conf $SITE/server/nginx.conf
sudo ln -s $SITE/server/nginx.conf /etc/nginx/sites-available/rajworthman.abhitcare.cloud
sudo ln -s $SITE/server/nginx.conf /etc/nginx/sites-enabled/rajworthman.abhitcare.cloud
sudo nginx -t && sudo systemctl reload nginx      # nginx -t must say "ok" before reloading
```

The domain needs a DNS **A record** for `187.77.178.120` (abhitcare.cloud's DNS is in the Hostinger account). Then:

```bash
sudo certbot --nginx -d rajworthman.abhitcare.cloud --redirect   # adds the 443 block to server/nginx.conf
curl https://rajworthman.abhitcare.cloud/api/health
```

Certbot renews the certificate automatically.

## 5. Create the first admin (once)

```bash
curl -X POST https://rajworthman.abhitcare.cloud/api/admin/seed \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@rajworthman.com","password":"<strong password>","secret":"<ADMIN_SETUP_SECRET from .env>"}'
```

## 6. Updating to a new version

Push to `main` (from VS Code or anywhere). `.github/workflows/deploy.yml` connects to the server with the repo
secrets `VPS_HOST`, `VPS_USERNAME` (root) and `VPS_SSH_KEY`, and the server lets that key run only
`server/deploy.sh` (a `command=` entry in /root/.ssh/authorized_keys, comment `rajworthman-github-deploy`).

`deploy.sh` fetches `main` into `repo.git/` and:

1. stops early if nothing changed, or if only docs, `deploy/` or `.github/` changed (no rebuild, no restart)
2. backs up the database to `backups/pre-deploy-*.dump`
3. builds the release in `app.new/`, linked to `.env` and `data/`; a build failure leaves the live site as it is
4. runs `prisma migrate deploy`, swaps the release in (the old one becomes `app.prev/`) and restarts the API
5. health-checks the API, port 8080 and the HTTPS address, and puts the old release back if they fail

Log: `/var/log/rajworthman-deploy.log`. To deploy by hand on the server, run the same script without arguments.

The APK is not in git. To publish a new one, upload it before pushing the version bump:

```bash
scp release/RajWorthman-v0.0.4.apk root@187.77.178.120:/root/rw-deploy/
```

The deploy of version 0.0.4 copies it into `data/downloads/` and makes it `RajWorthman-latest.apk`.

## 7. Moving to another server

1. On the new server do sections 1.1–1.3 and 2.
2. Copy the site folder: `rsync -aH /var/www/rajworthman.abhitcare.cloud/ NEW_SERVER:/var/www/rajworthman.abhitcare.cloud/`
3. Restore the database (role password = the one in `.env`):

   ```bash
   sudo -u postgres psql -c "CREATE ROLE rajworthman WITH LOGIN PASSWORD '<from .env>';"
   sudo -u postgres createdb -O rajworthman rajworthman_db
   sudo -u postgres pg_restore -d rajworthman_db /var/www/rajworthman.abhitcare.cloud/backups/db-YYYY-MM-DD.dump
   ```

4. nginx: `server/nginx.conf` holds certbot's SSL lines, which point at a certificate the new server doesn't have
   yet. Copy `deploy/nginx-rajworthman.conf` over it, link it (section 4), and run certbot after step 6.
5. Create the `rajworthman` user (section 3.1), then
   `pm2 start /var/www/rajworthman.abhitcare.cloud/server/pm2.config.cjs && pm2 save && pm2 startup`
6. Change the `rajworthman` A record in abhitcare.cloud's DNS to the new server's IP.
7. Copy `/etc/cron.d/site-backups` so the nightly backup keeps running, and the `rajworthman-github-deploy` line of
   /root/.ssh/authorized_keys so pushes keep deploying. Update the `VPS_HOST` secret.
