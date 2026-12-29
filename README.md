# RajWorthman — Driver Partner Portal

*Drive | Manage | Grow* · Version 0.0.1 (Sprint 1) — see [CHANGELOG.md](CHANGELOG.md)

A full-stack web application for managing RajWorthman driver partner registrations, document verification, and admin approvals.

---

## Features

- 3-step driver registration wizard (personal details → driving info → documents)
- Profile photo upload directly to Cloudinary
- Document uploads (Aadhaar, Licence, PAN, Address Proof) stored on Cloudinary
- JWT authentication with refresh token rotation
- Driver dashboard with profile completion tracker
- Admin panel to approve / reject / flag driver applications
- In-app notifications for status updates
- 404 page, rate limiting, helmet security headers

---

## Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, Zustand, React Hook Form, Zod, React Router DOM, Lucide Icons |
| Backend | Node.js, Express 5, TypeScript, Prisma ORM, PostgreSQL, JWT, bcryptjs, Helmet, express-rate-limit |
| Storage | Cloudinary (images & documents) |

---

## Prerequisites

- Node.js 18+
- PostgreSQL 14+
- npm 9+
- A free [Cloudinary](https://cloudinary.com) account

---

## Project Structure

```
trvel_app/
├── backend/          # Express API
│   ├── prisma/       # Schema and migrations
│   └── src/
│       ├── controllers/
│       ├── middlewares/
│       ├── routes/
│       └── utils/
└── frontend/         # React + Vite app
    └── src/
        ├── features/registration/   # 3-step wizard
        ├── layouts/
        ├── pages/
        ├── services/
        └── store/
```

---

## Setup

### 1. Clone the repo

```bash
git clone https://github.com/PosibabuYalla/traveline.git
cd traveline
```

### 2. Create the database

```sql
CREATE DATABASE travelline_db;
```

### 3. Configure the backend

```bash
cd backend
cp .env.example .env
```

Edit `backend/.env` and fill in every value:

```env
DATABASE_URL="postgresql://<user>:<password>@localhost:5432/travelline_db"

JWT_SECRET="a-long-random-string-at-least-32-chars"
JWT_REFRESH_SECRET="another-long-random-string-different-from-above"
JWT_EXPIRES_IN="15m"
JWT_REFRESH_EXPIRES_IN="7d"

PORT=3001
NODE_ENV="development"
CORS_ORIGIN="http://localhost:5173"

ADMIN_SETUP_SECRET="choose-a-secret-for-the-one-time-admin-seed"
```

> **Important:** The server will refuse to start if `JWT_SECRET` or `JWT_REFRESH_SECRET` are missing or weak.

### 4. Run migrations and start the backend

```bash
npm install
npx prisma migrate dev --name init
npx prisma generate
npm run dev
```

API runs on **http://localhost:3001**

### 5. Configure the frontend

```bash
cd ../frontend
cp .env.example .env   # or create .env manually
```

`frontend/.env`:

```env
VITE_API_URL=/api
VITE_CLOUDINARY_CLOUD_NAME=your_cloud_name
VITE_CLOUDINARY_UPLOAD_PRESET=your_unsigned_preset
```

Cloudinary is optional for local development: if `VITE_CLOUDINARY_CLOUD_NAME` / `VITE_CLOUDINARY_UPLOAD_PRESET`
are not set, uploads are stored by the backend in `backend/uploads/` (via `POST /api/uploads`).

To get these values:
1. Log in to [cloudinary.com](https://cloudinary.com) → Settings → Upload
2. Create an **unsigned** upload preset (call it e.g. `driver-registration`)
3. Copy your cloud name from the dashboard

### 6. Start the frontend

```bash
npm install
npm run dev
```

App runs on **http://localhost:5173**

To open it from a phone on the same Wi-Fi, run `npx vite --host` and browse to `http://<your-PC-IP>:5173`.
Add that origin to `CORS_ORIGIN` in `backend/.env` (comma-separated list).

---

## Public website & app download

`/` is the public home page (services, driver sign-up, app download). Its **Download for Android** button
fetches `/downloads/RajWorthman-latest.apk`, served by the backend from `backend/downloads/` (not committed).
The version, file size and optional contact details are in `frontend/src/config/site.ts`
(or `VITE_CONTACT_PHONE`, `VITE_CONTACT_EMAIL`, `VITE_CONTACT_ADDRESS`, `VITE_APK_URL`).

## Deploying to a VPS

See **[deploy/DEPLOY_VPS.md](deploy/DEPLOY_VPS.md)** for PostgreSQL setup (with the full schema in
`deploy/schema.sql`), PM2, Nginx (`deploy/nginx-rajworthman.conf`), HTTPS and backups.

## Mobile apps (Android & iOS)

The same React app is packaged as native apps with [Capacitor](https://capacitorjs.com)
(`frontend/android`, `frontend/ios`, config in `frontend/capacitor.config.json`).

Inside the app the API must be an absolute URL the phone can reach — set it in `frontend/.env.android`:

```env
VITE_API_URL=http://<your-PC-LAN-IP>:3001/api   # or your deployed API, e.g. https://api.example.com/api
```

and make sure `backend/.env` `CORS_ORIGIN` includes `http://localhost,capacitor://localhost` (the app origins on Android / iOS).

### Android APK

Requires JDK 21 and the Android SDK (platform 35, build-tools 35) — set `JAVA_HOME` and `ANDROID_HOME`, or
`sdk.dir` in `frontend/android/local.properties`.

```bash
cd frontend
npm run apk
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

Install it on a phone (enable "Install unknown apps"), or `adb install -r app-debug.apk`.
The phone must be on the same network as the backend, and Windows Firewall must allow Node.js on port 3001.

### iOS

iOS builds need a Mac with Xcode:

```bash
cd frontend
npm run build:ios
npx cap open ios   # build & run from Xcode (a signing team is required for a real device)
```

---

## Creating the first admin account

This is a one-time step. The `/api/admin/seed` endpoint creates an admin user using the secret you set in `ADMIN_SETUP_SECRET`. Run it once with curl or Postman:

```bash
curl -X POST http://localhost:3001/api/admin/seed \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@rajworthman.com","password":"<your-password>","secret":"<your-ADMIN_SETUP_SECRET>"}'
```

After this, log in at **http://localhost:5173/admin/login** with those credentials.

---

## Environment Variables

### backend/.env

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Strong random string for access tokens. Also signs `/uploads` links, so changing it expires every file link that has been shared |
| `JWT_REFRESH_SECRET` | Yes | Strong random string for refresh tokens |
| `JWT_EXPIRES_IN` | No | Access token TTL (default `15m`) |
| `JWT_REFRESH_EXPIRES_IN` | No | Refresh token TTL (default `7d`) |
| `PORT` | No | API port (default `3001`) |
| `CORS_ORIGIN` | No | Frontend origin (default `http://localhost:5173`) |
| `ADMIN_SETUP_SECRET` | Yes | Secret for the one-time admin seed endpoint |
| `SMTP_HOST` | No | SMTP server for email notifications |
| `SMTP_USER` | No | SMTP username |
| `SMTP_PASS` | No | SMTP password |
| `PUBLIC_APP_URL` | Yes in production | Public address of the site, e.g. `https://rajworthman.abhitcare.cloud`. Used for PhonePe return links and invoice links |
| `INVOICE_SELLER_NAME` / `_ADDRESS` / `_STATE` / `_GSTIN` / `_PHONE` / `_EMAIL` | No | Seller details printed on invoices. With a valid `INVOICE_SELLER_GSTIN`, payments get GST tax invoices (series `RW/yy-yy/00001`); without one they get payment receipts (`RWR/yy-yy/00001`) |
| `INVOICE_SAC` | No | SAC code on invoices (default `998599`; confirm with your CA) |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | No | Path to the Firebase service-account JSON. Turns on push notifications |
| `DISABLE_JOBS` | No | `true` stops the background jobs (request expiry, plan reminders, clean-up) |

### frontend/.env

| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | Yes | Backend URL prefix (use `/api` with a proxy, or full URL) |
| `VITE_CLOUDINARY_CLOUD_NAME` | Yes | Your Cloudinary cloud name |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | Yes | Unsigned upload preset name |
| `VITE_PUSH_ENABLED` | No | `true` (in `.env.android`) once `google-services.json` is in `android/app/`. Leave it off before that: without the Firebase file, registering for push crashes the app |

### Push notifications (Firebase)

1. In the Firebase console create a project and add an **Android app** with package `com.rajworthman.driver`.
2. Download `google-services.json` into `frontend/android/app/`.
3. Set `VITE_PUSH_ENABLED=true` in `frontend/.env.android` and rebuild the APK.
4. In Project settings → Service accounts, generate a private key. Copy it to the server, `chmod 600` it, and set `FIREBASE_SERVICE_ACCOUNT_FILE` to its path.

Every in-app notification is then also sent as a push on the `rajworthman_alerts` channel. Tapping it opens the related screen.

---

## Application Routes

| Route | Description |
|---|---|
| `/` | Public website (the Android app opens straight to the app instead) |
| `/login` | Mobile number + OTP login |
| `/signup/:step` | Sign-up: role → language → permissions → phone/OTP → details → (drivers) work type |
| `/driver` | Driver home: online switch, trip, quick actions, road alerts on the route, places, remaining steps |
| `/driver/task/:task` | address · licence · experience · emergency · vehicle |
| `/driver/documents` | Upload / re-upload documents (camera, gallery, files) |
| `/driver/alerts?tab=road\|notifications[&view=places\|mine]` | Road alerts (route, places, own posts) and notifications |
| `/driver/profile` | Profile + language |
| `/fleet` | Fleet owner home: running trips, find drivers, quick actions, waiting requests, journey, fleet |
| `/fleet/journey` | Level, totals and milestones |
| `/fleet/vehicles/new` | Add a vehicle with photos |
| `/fleet/drivers` | Drivers nearby on an OpenStreetMap map |
| `/fleet/drivers/:id[/book]` | Driver profile, booking request |
| `/fleet/jobs[/new\|/:id]` | Job posts, post a job, applicants |
| `/fleet/trips[/:id]` | Bookings, live trip map, handover, release, rating |
| `/fleet/subscription` | Plan, payment (PhonePe / cash), history |
| `/fleet/manage[/bills\|/drivers[/:id]\|/vehicles[/:id]\|/trips\|/staff]` | My business (free): month summary, bills to approve, driver ledger, vehicle papers, trips, staff logins |
| `/driver/account` | Driver: pay and bills with each owner |
| `/staff[/bills\|/drivers\|/vehicles\|/trips\|/profile]` | Staff login (manager / accountant) for one owner's books |
| `/driver/jobs`, `/driver/trips[/:id]` | Open jobs and applications; booking requests and trips |
| `/admin/payments` | Confirm cash payments |
| `/admin/login` | Admin login (email + password) |
| `/admin/drivers?bucket=` | all · incomplete · completed · rc_pending · resubmission · approved · rejected |
| `/admin/drivers/new` | Admin registers a driver |
| `/admin/drivers/:id` | Driver detail, per-document accept / re-upload, accept / reject driver |
| `/admin/fleet-owners[/:id]` | Fleet owners and their vehicles |
| `/admin/tasks` | Team tasks (super admin) / my tasks (employee) |
| `/admin/employees` | Employee logins and their sections (super admin) |
| `/admin/affiliates[/:id]` | Affiliates, invite links, downline (super admin) |
| `/admin/road-alerts` | Moderate road alerts and places |
| `/join?ref=CODE` | Referral link: saves the code and opens sign-up |
| `/partner/join/:token` | Affiliate invite link from the super admin |
| `/partner`, `/partner/downline`, `/partner/profile` | Partner (affiliate) app |

---

## API Reference

### Auth (drivers and fleet owners)
```
POST /api/auth/otp/send       # { phone } → { isRegistered, testMode }
POST /api/auth/otp/verify     # { phone, otp } → session, or { isNewUser, signupToken }
POST /api/auth/signup         # { signupToken, role, language, firstName, lastName, dateOfBirth, registrationType?, vehicleTypes?, referralCode? }
                              # role AFFILIATE needs { inviteToken, city? }
GET  /api/auth/referral/:code        # is this referral code valid → { name }
GET  /api/auth/affiliate-invite/:token  # invite check → { name, phoneHint, expiresAt }
POST /api/auth/refresh
POST /api/auth/logout
GET  /api/auth/me
PUT  /api/auth/me/language
```
`OTP_TEST_MODE=true` (the default) accepts `OTP_TEST_CODE` (default `1234`) for every number. Set it to `false` once an SMS provider is connected.

### Driver
```
GET  /api/drivers/me
PUT  /api/drivers/registration/step/1   # { address }
PUT  /api/drivers/registration/step/2   # { licence?, experience?, emergencyContact? }
PUT  /api/drivers/me/location           # { latitude, longitude }
PUT  /api/drivers/me/availability       # { isAvailable }
POST /api/drivers/registration/submit   # 400 with the missing items until everything required is done
POST /api/documents/save-url            # { documentType, fileUrl, fileName }
POST /api/vehicles · PUT /api/vehicles/:id
GET  /api/notifications · PUT /api/notifications/read-all
```

### Driver: profile extras, jobs, trips (sprint 3)
```
PUT  /api/drivers/me/profile              # { preferredRoutes[], badgeNumber, badgeExpiry }
PUT  /api/drivers/me/route                # { route: LOCAL | INTERCITY | INTERSTATE | null }
POST /api/drivers/me/employments · PUT/DELETE /api/drivers/me/employments/:id
GET  /api/drivers/jobs?vehicleType=&routeType= · GET /api/drivers/applications
POST /api/drivers/jobs/:id/apply · DELETE /api/drivers/jobs/:id/apply
GET  /api/drivers/bookings · GET /api/drivers/bookings/:id
PUT  /api/drivers/bookings/:id            # { action: ACCEPT | DECLINE | REPORT | START | END, ... }
POST /api/drivers/bookings/:id/location   # live ping while IN_TRIP (max 1 per 5 s)
```

### Road alerts (v0.0.4)
```
GET    /api/drivers/road-alerts            # { mode, reason, canPost, alerts, places, mine } along the current route
POST   /api/drivers/road-alerts            # { kind, photoUrl, latitude, longitude, title?, note? }  409 DUPLICATE → { alertId }
PUT    /api/drivers/road-alerts/:id/vote   # { up: boolean }
DELETE /api/drivers/road-alerts/:id        # own post only
```

### Partner (affiliate app)
```
GET /api/partner/me         # code, link, summary, 5 recent sign-ups
GET /api/partner/downline   # everyone who signed up with the code
```

### Fleet owner
```
GET  /api/fleet/me · PUT /api/fleet/me · PUT /api/fleet/me/location
GET  /api/fleet/journey                   # level, totals, milestones
POST /api/fleet/vehicles · DELETE /api/fleet/vehicles/:id
POST /api/fleet/me/submit
GET  /api/fleet/drivers/nearby?lat=&lng=&radiusKm=&vehicleType=&routeType=
GET  /api/fleet/drivers/:id
GET  /api/fleet/jobs · POST /api/fleet/jobs (402 without subscription) · PUT /api/fleet/jobs/:id/status
GET  /api/fleet/jobs/:id/applicants · PUT /api/fleet/applications/:appId   # { decision: ACCEPT | REJECT }
GET  /api/fleet/bookings · POST /api/fleet/bookings (402 without subscription; optional dropLat/dropLng) · GET /api/fleet/bookings/:id
PUT  /api/fleet/bookings/:id              # { action: CANCEL | APPROVE_HANDOVER | RELEASE }
POST /api/fleet/bookings/:id/rating       # { stars 1-5, comment }
GET  /api/fleet/subscription · POST /api/fleet/subscription/checkout   # { method: CASH | PHONEPE }
GET  /api/fleet/subscription/orders/:orderId
PUT  /api/fleet/subscription/billing      # { companyName, gstin, billingAddress, city, state }
GET  /api/fleet/subscription/payments/:id/invoice   # -> { url } valid 10 minutes
GET  /api/invoices/:id.pdf?t=<token>[&download=1]   # the invoice / receipt PDF
POST /api/payments/phonepe/webhook        # PhonePe server callback
```
Without an active subscription, driver phone numbers come back masked to the last 3 digits.

### Owner management (v0.0.5, free for every fleet owner)
Owner JWT, or a staff JWT (`FLEET_STAFF`). OWNER: everything; MANAGER: money + fleet; ACCOUNTANT: money only. 403 `NO_PERMISSION` otherwise.
Money is in paise. Ledger sign: + means the owner owes the driver. Nothing is deleted: entries are reversed.
```
GET  /api/manage/me · /api/manage/overview · /api/manage/summary?month=YYYY-MM · /api/manage/summary.csv?month=
GET  /api/manage/drivers · POST /api/manage/drivers        # { name, phone, payType: MONTHLY|PER_TRIP|PER_DAY, pay (₹), joinedOn? }
GET  /api/manage/drivers/:id · PUT /api/manage/drivers/:id  # { name?, payType?, pay?, isActive?, joinedOn?, leftOn?, notes? }
GET  /api/manage/drivers/:id/statement?month=YYYY-MM        # money access -> { url, month, expiresInDays: 7 }
POST /api/manage/drivers/:id/entries                       # { kind: ADVANCE|PAYMENT|ADJUSTMENT, amount, note, direction? }
POST /api/manage/entries/:id/reverse                       # { reason }
POST /api/manage/salaries                                  # { month } one SALARY row per monthly driver, never twice; part month by joinedOn/leftOn
GET  /api/manage/bills?status=&flagged=1&driverId=&vehicleId=&month=&page=
POST /api/manage/bills                                     # owner/staff bill, accepted at once
PUT  /api/manage/bills/:id                                 # { action: ACCEPT | REJECT, reason }
POST /api/manage/bills/:id/reverse                         # { reason }
GET  /api/manage/vehicles · GET/PUT /api/manage/vehicles/:id   # { currentKm, serviceDueKm }
PUT  /api/manage/vehicles/:id/papers/:type · DELETE …      # INSURANCE|PERMIT|FITNESS|PUC|ROAD_TAX|RC { expiryDate, number?, fileUrl? }
GET  /api/manage/trips · POST /api/manage/trips · PUT /api/manage/trips/:id   # { action: FREIGHT | COMPLETE | CANCEL }
GET  /api/manage/staff · POST /api/manage/staff · PUT /api/manage/staff/:id    # owner only
GET  /api/drivers/accounts                                 # driver: balance, entries and bills per owner
GET  /api/drivers/accounts/:id/statement?month=           # driver: own statement link
GET  /api/statements/:id.pdf?m=YYYY-MM&t=<token>           # the statement PDF (signed, 7 days)
POST /api/drivers/bills                                    # driver: { bookingId | fleetDriverId, category, amount, slipUrl, litres?, odometerKm?, … }
```
Bills are flagged `DUPLICATE_BILL`, `DUPLICATE_PHOTO`, `ODOMETER_BACK` or `LOW_MILEAGE` (below 75% of the vehicle's average after 3 fills).
`POST /api/fleet/bookings` now needs `payAmount` (whole ₹100–₹10,00,000, per trip); without it the answer is 400 `APP_UPDATE_REQUIRED`.

### App version (v0.0.6)
```
GET  /api/app/version    # public: { latest, minSupported, apkUrl, sizeMb }; env MIN_APP_VERSION forces an update
```

### Notifications (drivers and fleet owners)
```
GET /api/notifications · GET /api/notifications/unread-count · PUT /api/notifications/read-all
POST /api/push/token · DELETE /api/push/token   # { token, platform } device registration for push
```

Uploaded files (`/uploads/...`) need a signed link. API responses sign them automatically (valid at least 24 hours); unsigned links return 403.

### Admin (super admin or employee JWT)
Employees only reach the sections ticked for them (`drivers`, `fleet`, `payments`, `alerts`); otherwise 403 `code: NO_SECTION`. Super-admin-only routes return 403 `code: SUPER_ONLY`.
```
POST /api/admin/seed                     # One-time admin account creation
POST /api/admin/login
GET  /api/admin/stats                    # counts per bucket + fleet
GET  /api/admin/drivers                  # ?bucket=&search=&page=
POST /api/admin/drivers                  # register a driver
GET  /api/admin/drivers/:id
PUT  /api/admin/drivers/:id/status       # { status, rejectionReason }
PUT  /api/admin/documents/:id            # { status: VERIFIED | RESUBMISSION_REQUIRED, reason }
GET  /api/admin/fleet-owners · GET /api/admin/fleet-owners/:id
PUT  /api/admin/fleet-owners/:id/status
GET  /api/admin/payments?status=&method=
PUT  /api/admin/payments/:id             # { decision: CONFIRM | REJECT }  (cash payments)
GET  /api/admin/payments/:id/invoice     # -> { url }
PUT  /api/admin/drivers/:id              # edit names, DOB, mobile, alternate mobile, vehicle types, routes, address, experience
PUT  /api/admin/fleet-owners/:id         # edit names, mobile, company, city, billing address, state, GSTIN
PUT  /api/admin/accounts/:userId/active  # { active, reason }  deactivate / reactivate a login
GET  /api/admin/duplicates · POST /api/admin/duplicates/resolve   # { mobileNumber, keepDriverId }
GET  /api/admin/export/:kind             # drivers | fleet-owners | payments  (CSV, opens in Excel)
GET  /api/admin/audit?entity=&action=&entityId=&page=
GET  /api/admin/me                       # who is signed in, sections, open tasks
GET  /api/admin/tasks?status=&assignedTo=&mine=1 · POST /api/admin/tasks (super) · PUT /api/admin/tasks/:id
GET  /api/admin/employees · POST /api/admin/employees · PUT /api/admin/employees/:id   # super admin
GET  /api/admin/affiliates · GET /api/admin/affiliates/:id · PUT /api/admin/affiliates/:id/active   # super admin
GET  /api/admin/affiliates/invites · POST /api/admin/affiliates/invites · DELETE /api/admin/affiliates/invites/:id
GET  /api/admin/road-alerts?status=live|places|hidden|expired&kind=&page= · PUT /api/admin/road-alerts/:id   # { hidden, reason }
```
Admin login locks for 15 minutes after 5 wrong passwords. OTP: one send per 30 s, 5 per hour per phone; 5 wrong codes lock that phone for 15 minutes.

---

## Production Build

```bash
# Backend
cd backend
npm run build
npm start

# Frontend
cd frontend
npm run build
# Serve the dist/ folder from your web server or deploy to Vercel / Netlify
```

Set `NODE_ENV=production` and `CORS_ORIGIN` to your production frontend URL in the backend `.env`.

---

## Security

- `.env` files are in `.gitignore` — never commit them
- JWT secrets must be strong; the server will crash on startup if they are missing or weak
- `ADMIN_SETUP_SECRET` controls who can create admin accounts — keep it private
- All routes use `helmet` headers and `express-rate-limit` (100 req/15 min general, 10 req/15 min auth, 20 req/15 min admin)
- Admin dashboard routes require a valid admin JWT; unauthenticated requests are redirected to `/admin/login`
