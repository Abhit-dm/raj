# Changelog

All notable changes to RajWorthman are recorded here.

## [0.0.6] — 2026-12-29 · Sprint 6

Update prompt in the app, bill and salary fixes, a driver statement PDF, and the owner screens in every language.

### Added
- **Update prompt** (Android app). `GET /api/app/version` (public) returns `{ latest, minSupported, apkUrl, sizeMb }`. `latest` is the newest `RajWorthman-v<x.y.z>.apk` in `downloads/`; `minSupported` is env `MIN_APP_VERSION` (default `0.0.5`). Below `minSupported` the app shows a screen that must be updated; below `latest` it shows a card the user can close.
- **Driver statement PDF** for a month: totals, every entry with a running balance (reversed rows in grey) and the bills. Owners and staff with money access: `GET /api/manage/drivers/:id/statement?month=` → `{ url, month, expiresInDays }`. Drivers: `GET /api/drivers/accounts/:id/statement?month=` (their own rows only). The link `/api/statements/:id.pdf?m=&t=` is signed and valid for 7 days, so it can be shared on WhatsApp.
- **Joining and leaving dates** on the owner's driver list (`FleetDriver.joinedOn`, `leftOn`). *Stopped working* asks for the last working day.

### Changed
- **Part-month salary.** *Add salaries* asks for the month and pays monthly drivers for the days they worked (joining and leaving days count, India time). The note reads `Salary YYYY-MM · X of Y days`. Drivers who left before the month are skipped; a month that has not started is refused.
- **Same-photo check** now covers bill photos stored on Cloudinary too (only URLs of our own Cloudinary account are fetched, 10 s, 15 MB at most).
- Booking without `payAmount` (apps older than 0.0.5) now returns 400 `APP_UPDATE_REQUIRED` with a message asking to update the app.
- The WhatsApp share of the month summary opens through the app's link opener, so it also works in the Android app.
- Owner management, driver pay & bills and the new screens are translated into all 11 languages.

### Database
- Migration `20261229150000_sprint6_salary_dates` (adds `joinedOn`, `leftOn`; fills them from `createdAt` / `updatedAt`).

## [0.0.5] — 2026-12-29 · Sprint 5

Owner management ("My business"), free for every fleet owner: driver bills with photo and owner approval, a driver ledger, pay terms, vehicle papers with reminders, trips, a month summary with Excel export, and staff logins for companies.

### Added
- **Booking pay.** `POST /api/fleet/bookings` requires `payAmount` (whole rupees, ₹100–₹10,00,000, `payType` PER_TRIP). The driver sees it before accepting. Bookings made from a job applicant copy the job's pay.
- **Owner's driver list** (`FleetDriver`): drivers booked through the app join it on accept; owners add their own (manual) drivers by name and phone. Pay terms per driver: monthly, per trip or per day.
- **Trips on the books** (`Trip`): app bookings create a trip on START and close it on END/RELEASE, adding the trip pay to the ledger once. Owners also add manual trips with freight, km and driver pay.
- **Driver bills** (`Expense`): fuel, toll, repair, food, loading, challan, parking, other. Drivers send them from the live trip (or up to 3 days after) or from *My pay & bills*, with a photo; the owner accepts or rejects. Bills the owner or staff write in are accepted at once. Checks: same bill number, same photo (sha256), km lower than before, mileage below 75% of the vehicle's average.
- **Driver ledger** (`LedgerEntry`): trip/day pay, salary, bills paid back, advances, payments, adjustments. Rows are never deleted; a reversal row points at the original. Duplicate salary/trip/bill rows are blocked by a unique `dedupeKey`.
- **Salary run** per month for monthly drivers (adds each month once).
- **Vehicle papers** (`FleetVehicleDocument`): insurance, permit, fitness, PUC, road tax, RC with expiry; reminders at 15 days, 3 days and on expiry (background jobs). Vehicle km and service-due km; odometer history (`VehicleOdometer`).
- **Month summary**: spend by category, per vehicle (trips, km, litres, km/l, freight, driver pay, profit) and per driver; CSV for Excel (formula-safe).
- **Company mode**: staff logins (`FleetStaff`, role `FLEET_STAFF`) as Manager or Accountant, up to 25 per owner; they sign in with OTP and land on `/staff`. Switching a login off signs it out at once.
- Home screens: fleet home gets a *My business* strip (bills to approve, owed to drivers, this month, papers expiring); driver home gets *My pay & bills*. Profile rows for both.
- Admin: per-vehicle **Verify / Ask to check** (`PUT /api/admin/fleet-vehicles/:id`), a *Vehicles waiting* list and count.

### Changed
- Employees see sidebar counts only for the sections they can open.
- Deleting a road alert also deletes its photo from disk when no other alert uses it.
- Driver home quick button *Dhaba & parking* is replaced by *My pay & bills* for approved drivers (places stay under Road alerts).

### Removed
- Empty sprint-1 tables `VehicleDocument`, `VehiclePhoto`, `DriverConsent`, `DriverPermission` (0 rows on live).

### Database
- Migration `20261229090000_sprint5_owner_management`.

## [0.0.4] — 2026-12-15 · Sprint 4

Road alerts, affiliates, employee logins, a glass redesign, billing, automatic jobs, security hardening and admin tools.

### Added (part 2, 2026-12-15)
- **Road alerts between drivers.** Temporary alerts (RTO check, traffic jam, accident, road work, road closed) expire 5 hours after posting; places (dhaba, safe parking, rest stop, mechanic) stay. Every post needs a photo taken on our server and a GPS point in India, from an approved driver; 10 posts a day; a nearby duplicate counts as a confirmation instead. Drivers vote; 3+ down votes (more than up) hide a post. The feed follows the trip route (current position → booking destination, 10 km corridor), else the heading from the last 30 minutes of trip points, else 25–30 km around; anything within 5 km always shows. Drivers on a running trip are notified of new alerts ahead of them. Temporary alerts are deleted 30 days after they end.
- **Optional destination pin** on bookings (`dropLat`/`dropLng`).
- **Affiliates.** Super admin creates single-use invite links (7 days, optionally locked to a phone). The partner signs up with phone OTP and gets a code (`RW` + 6 characters) and a referral link `/join?ref=CODE`. Users who sign up with a code are linked to the partner (`User.referredById`). Partner app: home, downline with stages. Admin: list, downline, enable/disable, invites.
- **Employee logins.** New role `EMPLOYEE` signs in to the admin panel with email and password; the super admin ticks sections (drivers, fleet, payments, alerts). Access is read from the database on every request. Tasks with priority, due date, link, status and notes.
- **Fleet owner journey** (`GET /api/fleet/journey`): level by completed trips, totals and milestones.
- **Redesigned home screens** for drivers and fleet owners with the most-used actions first; glass UI kit, floating dock with swipe between tabs, sheet drag-to-close, page transitions; vehicle emojis.
- Translations for the new screens in all 11 languages (Hindi complete; the other languages cover all labels, and some longer help sentences show in English).

### Changed (part 2)
- `requireAdmin` middleware removed; admin routes use `requireStaff` + `requireSection` / `requireSuper`. 403 responses carry `code: NO_SECTION | SUPER_ONLY`, and the admin panel only signs out on other 403s.
- The driver **Alerts** tab has two sections (Road alerts, My notifications).

### Added (part 1, 2026-12-14)
- **GST invoices.** Every successful plan payment gets a PDF. With the company GSTIN configured on the server it is a tax invoice (series `RW/26-27/00001`, CGST + SGST inside the seller's state, IGST outside). Until then it is a payment receipt (`RWR/26-27/00001`). Numbers are sequential per financial year and never reused. Each invoice keeps the details it was issued with.
- **Billing details** for fleet owners (company, optional GSTIN, address, city, state) on the Subscription screen. A GSTIN is checked, including its check digit and that it matches the state.
- **Invoice / Receipt button** on each paid payment, for owners and in the admin Payments page. In the app the PDF opens in the phone's browser and saves to Downloads.
- **Automatic jobs** every 10 minutes:
  - booking requests not answered in 24 hours are cancelled, and both sides are told
  - owners get a reminder 3 days before the plan ends (not when a renewal is already paid), and a notice when it ends
  - trip GPS points older than 90 days are deleted
- **Push notifications** (Firebase). The app and server are ready; they switch on once the Firebase files are added. Every in-app notification is then also a phone notification that opens the related screen.
- **Admin tools:**
  - edit driver details (name, date of birth, mobile, alternate mobile, vehicle types, routes, address, experience) and fleet owner details (including billing and GSTIN)
  - deactivate or reactivate any login, with a reason (signs them out everywhere)
  - **Duplicate numbers** page to merge drivers who registered twice with one number
  - **Export to Excel** (CSV) for drivers, fleet owners and payments
  - **Audit log** page: every sign-in, approval, edit, payment and export, with filters and a History link on each driver and owner
- The Android app talks to `https://rajworthman.abhitcare.cloud`.

### Security
- Uploaded documents and photos are only served through signed links that expire, so a copied link stops working.
- OTP limits per phone number: one code every 30 seconds, 5 per hour; 5 wrong codes lock that number for 15 minutes.
- Admin login locks for 15 minutes after 5 wrong passwords. Every attempt is in the audit log.
- Driver sign-up step 1 only accepts a profile photo uploaded to our server, and the mobile number is the verified login number.

### Database
- Four migrations, all additive:
  - `20261215090000_sprint4_road_alert_enum` adds `ROAD_ALERT` to `NotificationType`.
  - `20261215090100_sprint4_alerts_affiliates_staff` adds `RoadAlert`, `RoadAlertVote`, `Affiliate`, `AffiliateInvite`, `StaffTask`, user columns (`displayName`, `staffSections`, `lastLoginAt`, `referredById`) and `Booking.dropLat/dropLng`.
  - `20261214090000_sprint4_billing_security_push` adds columns and tables only.
  - `20261214090100_short_upload_paths` rewrites stored upload links from `http://<host>/uploads/x` to `/uploads/x`, so they work on both the IP and the https domain.
- No data is removed.

## [0.0.3] — 2026-12-08 · Sprint 3

Jobs, bookings, live trips and the fleet owner subscription.

### Added
- **Back button** that stays inside the app: it closes open panels first, then goes to the previous screen (or the screen's parent). On a home tab you press back twice to exit.
- **Driver with Fleet** sign-up option: one account with both the driver and fleet owner apps, and a switch between them.
- **Permissions screen** text written separately for drivers and fleet owners.
- **Under-18 hold**: the sign-up screen shows the exact date the person can register (their 18th birthday) and opens on that day.
- **Driver profile additions** (after sign-up, under "Get more work"): preferred routes (local, intercity, interstate), driver badge, previous fleet owners (company, fleet size, owner phone, experience, routes).
- **Driving now**: drivers set the route type they are working on, and fleet owners see it on the map.
- **Jobs**: fleet owners post jobs, and drivers browse, filter and apply with a message. Owners hire from the applicants.
- **Bookings and trips**: owner books a driver, then the driver accepts, reports at the vehicle (photo + live location), the owner approves the handover, the trip runs with live tracking, the owner releases the driver and rates them. A booked driver is hidden from other owners until released.
- **Star ratings and reviews** on driver cards and profiles.
- **Fleet owner subscription**: ₹999 + 18% GST (₹1,178.82) for 30 days. It is needed to post jobs, book drivers and see full phone numbers (others see only the last 3 digits). Payment is by PhonePe (ready, waiting for merchant keys) or cash, which an admin confirms.
- **Notifications** for fleet owners (applicants, booking replies, trip updates, payments). Tapping one opens the related screen.
- **Admin**: Payments page to confirm or reject cash, subscription and trip counts in the sidebar, and a work profile (rating, routes, badge, previous employers) on driver details. Admin sessions now renew instead of ending after 15 minutes.
- Map filter order: truck, lorry, trailer, tanker, mini truck, bus, van, crane, tractor, ambulance, car, auto.

### Fixed (from the v0.0.2 report)
- Drivers who switch to Offline are no longer shown to fleet owners.
- File uploads need a login, and documents, vehicle photos and trip photos must be files uploaded to our server.
- Verified documents of an approved driver can't be swapped. A changed verified vehicle goes back for review with its RC.
- A duplicate licence number shows a clear message.
- Sprint-1 drivers (email sign-up) get their mobile number as login, so they can sign in with OTP.
- iOS: location permission text added.
- Find drivers showed no one when drivers had not shared a GPS location yet (common for older accounts and for anyone using the website, since browsers block GPS on plain http). Those drivers are now listed under **Other available drivers**, with their district, call and book buttons, and the same vehicle and route filters. They move onto the map once they share a location.
- Removed unused old API routes (dashboard, document upload/delete/resubmit, driver profile edit, vehicle delete).

### Database
- Two new migrations (`20261208090000_sprint3_enums`, `20261208090100_sprint3_jobs_bookings_payments`). They add tables and columns, and fill in the login phone and empty lists for older rows. No data is removed.

## [0.0.2] — 2026-11-23 · Sprint 2

The driver app is now a proper mobile app, and fleet owners can join.

### Added
- **Launch animation**: a RajWorthman truck drives the logo along a highway to the centre of the screen (tap to skip).
- **Steering-wheel app icon** and deeper navy and orange colours across the app.
- **Mobile app design**: phone-first screens with a bottom tab bar, large touch targets, bottom sheets and a highway-themed login.
- **New sign-up**: Driver or Fleet Owner, then language, permissions, mobile number + OTP, then name and date of birth. Drivers also choose "driver" or "driver with vehicle" and the vehicles they can drive.
- **11 languages**: English, Hindi, Telugu, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi and Odia. The app switches as soon as one is chosen, and it is saved to the account.
- **Mobile number + OTP login**. Test mode: the OTP is `1234` for every number (`OTP_TEST_MODE`) until an SMS provider is connected.
- **Permissions screen** (Android): location, camera, files, gallery, phone and messages.
- **Driver home checklist**: the remaining steps (address, licence, documents, vehicle, experience, emergency contact), then "Send for verification". Includes an online/offline switch.
- **Re-upload requests**: the admin can accept or ask for any single document again with a reason. The driver sees it on the home screen and in alerts.
- **Fleet owners**: sign-up, a fleet of vehicles with photos (and optional RC), sending for verification, and **Find drivers nearby** on a free OpenStreetMap map. Phone numbers are shown only for verified drivers.
- **Admin panel**: a sidebar with live counts (all registered, profile incomplete, profile completed, waiting RC approval, asked to re-upload, approved, rejected), **Register a driver**, and fleet owner review.

### Changed
- Email + password sign-up for drivers was replaced by mobile number + OTP. The admin still logs in with email + password.
- New drivers start as "Profile incomplete" and reach the admin queue only after sending their profile for verification.

### Database
- Two new migrations (`20261123115900_sprint2_enums`, `20261123120000_sprint2_phone_fleet`). They only add tables and columns, so no existing data is changed.

## [0.0.1] — 2026-11-23 · Sprint 1

First client preview build. Formerly "TravelLine".

### Added
- **RajWorthman branding**: new logo on all entry screens, app icon, splash screen, favicon and page title.
- **Android and iOS apps** built from the same code as the website (Capacitor). Android APK: `RajWorthman-v0.0.1.apk`.
- Local file storage for photos and documents (`POST /api/uploads`), used when Cloudinary is not configured.
- Mobile support: notch / safe-area padding, camera permission for document photos.
- **Public home page** (`/`) about RajWorthman's business and personal transport services, with driver sign-up and a **Download for Android** button served from the live server (`/downloads/RajWorthman-latest.apk`).
- **VPS deployment kit** (`deploy/`): PostgreSQL setup commands, full schema SQL, Nginx config, PM2, HTTPS and backups.

### Fixed
- Security: drivers could mark their own vehicle as verified; vehicle and registration fields are now whitelisted.
- Adding a vehicle during sign-up always failed.
- The success page appeared even when submission failed, and steps 1–2 moved on after failed saves. Errors are now shown and the user can retry.
- Users were logged out at random (refresh tokens were thrown away, and duplicate tokens were issued).
- On phones, the side menu stayed open over every page.
- Wizard steps opened scrolled to the bottom.
- Admin pages ran off the side of the screen on phones.
- Dashboard always showed "Address" and "Driving Licence" as not done.
- Top bar showed "Driver" instead of the driver's name after sign-up.
- Backend and frontend builds failed on TypeScript errors.
- The backend opened a separate database connection pool per controller.
- Behind a reverse proxy, rate limits applied to all users at once; the real client IP is now used in production.

### Known limitations
- The demo runs at `http://187.77.178.120:8080` (port 8080, because the VPS already hosts another site on 80/443) without HTTPS. HTTPS needs a full domain name (e.g. `client-demo.example.com`) pointing to the server.
- The APK is a debug build, for testing only. It is not signed for Play Store release.
- iOS builds need a Mac with Xcode.
- Trip History, Earnings and Support pages are placeholders.
- There is no screen yet for uploading vehicle documents.
- Forgot-password emails need SMTP settings.
