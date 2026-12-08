# RajWorthman v0.0.3: Sprint 3 preview

*Drive | Manage | Grow*

This update connects fleet owners and drivers: jobs, bookings, live trips, ratings and the fleet owner plan.

## What's new

**For everyone**
- The phone's back button now works like any good app. It closes pop-ups first, goes back one screen, and asks you to press again before leaving the app.
- A new sign-up option, **Driver with Fleet**, gives one account both apps, with a switch at the top.
- Anyone under 18 is told the exact date they can register, and can sign up from that day.

**Drivers (free)**
- **Jobs tab:** see open jobs from fleet owners, filter by route and vehicle, and apply with a short message.
- **Trips tab:** accept or decline booking requests. At the vehicle, take a photo (your location is sent with it). After the owner approves, start the trip. Your live location is shared while the app is open, then you end the trip.
- **Driving now:** tell owners whether you are on local, intercity or interstate work.
- **Get more work:** add preferred routes, driver badge and previous fleet owners to your profile.
- Ratings from owners appear on your profile.

**Fleet owners**
- **Find drivers:** each driver card shows star rating, experience, routes and distance. Busy and offline drivers are hidden.
- **Book a driver**, or **post a job** and hire from the applicants.
- **Trips:** see the driver's photo at the vehicle, approve the handover, track the vehicle live on the map, then release and rate the driver.

**Fleet owner plan: ₹999 + 18% GST = ₹1,178.82 for 30 days**
- Needed to post jobs, book drivers, and see full phone numbers or call. Without it, numbers show only the last 3 digits.
- Pay by cash: our team confirms it in the admin panel and the plan starts right away. Online payment through PhonePe switches on as soon as the merchant account is connected.
- Buy or renew from **Profile → Subscription** or from any locked feature.

**Your team (admin panel)**
- **Payments** page: confirm cash received, or reject a payment.
- The sidebar shows active subscriptions, open jobs and running trips.
- Each driver's page shows rating, routes, badge and previous employers.

## How to try it
- **Android:** open **http://187.77.178.120:8080** on the phone, tap **Download for Android** and install over the old version.
- **Admin panel:** http://187.77.178.120:8080/admin/login

## Please note
- The OTP is still in **test mode (1234)** until an SMS provider is connected.
- **Online payment** stays off until PhonePe merchant keys are added; cash works now.
- **Live tracking** works while the driver keeps the trip screen open. Tracking with the phone locked can be added later; it needs a Google Play location declaration.
- Maps use free OpenStreetMap tiles, which suit a demo but not heavy live use.
- Translations should be checked by native speakers before launch.
