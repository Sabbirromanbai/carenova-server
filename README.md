# CareNova — Server

CareNova is a next-generation telehealth and specialist care booking platform for Bangladesh. Patients search verified specialists by department, city and consultation fee, get AI-guided symptom triage, book online or in-person slots, and pay through SSLCommerz. Doctors (operators) manage their schedule, patient queue, digital prescriptions and earnings analytics. Admins verify doctor credentials, manage departments and users, and audit every booking and transaction.

This repository is the **backend API**: Express + TypeScript + MongoDB (Mongoose), JWT role-based auth, SSLCommerz payments (with a mock gateway fallback for demos), and an AI health-triage endpoint (Gemini when a key is configured, smart Bangla + English rule-based triage otherwise).

- **Live API:** https://carenova-server.onrender.com
- **Live client:** https://carenova-client.vercel.app/
- **Client repo:** https://github.com/Sabbirromanbai/carenova-client

## Test credentials

| Role    | Email                    | Password     |
| ------- | ------------------------ | ------------ |
| Admin   | `admin@caresync.com`     | `Admin@1234` |
| Doctor  | `doctor@carenova.health` | `Doctor@123` |
| Patient | `patient@carenova.health`| `Patient@123`|

The doctor account is linked to the verified profile of Dr. Farhana Rahman (Cardiology, Evercare Hospital). The patient account already has appointments, payments and saved specialists. Two extra doctor applications are seeded as **pending** so the admin verification flow can be demoed immediately.

## Local setup

```bash
npm install
cp .env.example .env   # optional — the server also runs with zero config
npm run dev            # http://localhost:5000  (tsx watch)
```

Production:

```bash
npm run build
npm start
```

Seed (DESTRUCTIVE — clears and re-seeds demo data in the configured database; refused in production unless `ALLOW_DESTRUCTIVE_SEED=true`):

```bash
npm run seed
```

### Database: zero-config by default

- If `MONGODB_URI` is set (e.g. MongoDB Atlas), the server connects to it.
- In **development only**, if it is not set, the server starts an in-memory MongoDB via `mongodb-memory-server` and seeds the full demo dataset (6 departments, 14 verified doctors, 2 pending doctors, 7 days of slots, appointments, payments, reviews).
- In **production** (`NODE_ENV=production`) the server refuses to boot without `MONGODB_URI`, `JWT_SECRET` and `CLIENT_URL` — it never silently falls back to in-memory data. `GET /api/health` reports the active mode (`"db": "memory" | "atlas"`) and returns `503` if the database connection drops.

### Environment variables

See `.env.example`. Key variables: `MONGODB_URI`, `JWT_SECRET`, `PORT`, `CLIENT_URL`, `SERVER_URL` (public API origin used for payment callbacks), `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE` (`false` = sandbox), `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `IMGBB_API_KEY`. Secrets are never logged.

- **Payments:** with SSLCommerz store credentials present, `POST /api/payments/init` creates a real SSLCommerz sandbox session (`https://sandbox.sslcommerz.com/gwprocess/v4/api.php`) with success/fail/cancel/IPN callbacks. The deployed demo uses the public SSLCommerz sandbox test store (`testbox`, from SSLCommerz docs) when no merchant credentials are set, so booking → sandbox gateway → success/fail/cancel callback can be tested with test card `4111111111111111` (any future expiry/CVC). Set real `SSLCOMMERZ_STORE_ID`/`SSLCOMMERZ_STORE_PASSWORD` in env to use your own store. Stripe Checkout test mode is also implemented: set `STRIPE_SECRET_KEY` (and `STRIPE_PUBLISHABLE_KEY`) on Render and payments init via Stripe (test card `4242 4242 4242 4242`, verified via session retrieve on the success page); without keys, SSLCommerz sandbox is tried, then demo mock fallback if unreachable.
- **AI triage:** with `GEMINI_API_KEY` present, triage uses the Gemini REST API; otherwise a built-in rule-based engine understands Bangla and English symptom keywords.
- **Image upload (ImgBB):** with `IMGBB_API_KEY` present, `POST /api/upload/image` accepts `{ image: "<base64 or data URL>", name? }` (JPG/PNG/WebP/GIF, max 5 MB, per-IP rate limit, works pre-auth for the register photo) and proxies it to ImgBB, returning `{ url, displayUrl, thumbUrl }`. Without the key it returns `503` with a clear message and the client falls back to pasting an image URL. Get a free key: create an account at https://imgbb.com, then open https://api.imgbb.com/ and copy the API key into the server environment (e.g. Render → Environment → `IMGBB_API_KEY`).
- **Google sign-in:** real Google Identity Services flow — client sends the Google ID token to `POST /api/auth/google`, server verifies it against `GOOGLE_CLIENT_ID` (google-auth-library, no secret needed), find-or-creates the user (new users choose Patient or Doctor role; doctors start pending verification) and returns the same JWT as email login. Set `GOOGLE_CLIENT_ID` here and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (same value) on the client to activate.

## Features

- **Auth & roles** — register as patient or doctor (operator), login, profile update; password rule (≥6 chars, ≥1 uppercase, ≥1 lowercase); suspended accounts blocked; JWT middleware returns `401` (no/invalid token) and `403` (wrong role).
- **Doctor discovery** — compound search across name/specialty/department/clinic/city, department + city + min/max fee filters, sorting (rating, fee, experience) and `skip()/limit()` pagination. Only verified + approved doctors are public; each card includes the next available slot.
- **Slots** — operators create/edit/delete slots (doctor identity auto-injected from the token); overlapping slots for the same doctor are rejected with a clean `409`.
- **Appointments** — atomic slot claiming prevents double-booking (`409` for the loser), booking references (`CN-XXXXXX`), patient cancellation of pending bookings frees the slot, operator queue with symptoms/history, status flow Pending → Confirmed (paid) → In-Progress → Completed with enforced transitions, attendance marking, digital prescriptions.
- **Payments** — SSLCommerz session init (sandbox by default), clearly-labelled demo checkout fallback when gateway credentials are absent, success/fail/cancel + IPN handlers with validation-API verification (amount/currency/transaction match) before any transaction is marked Paid, duplicate-payment protection, transaction records with booking ref, amount, status and timestamps; paying confirms the appointment.
- **Analytics** — operator earnings via MongoDB aggregation; admin global overview (revenue, users, doctors, active appointments, top specialties, monthly revenue).
- **Admin** — user management (role/status), doctor verification (approve/reject/suspend, BMDC license visible), department CRUD, all bookings, transaction audit — all paginated where lists are long.
- **AI health triage** — symptom message (Bangla or English) → recommended department, urgency level, top 3 verified specialists and a safety disclaimer (emergency symptoms advise calling 999).
- **Extras** — saved-specialists wishlist, support tickets from the contact form, patient reviews (one per patient per doctor, after a completed consultation) that recompute doctor ratings.

## API overview

| Area | Endpoints |
| ---- | --------- |
| Health | `GET /api/health` |
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `PATCH /api/auth/profile` |
| Doctors | `GET /api/doctors` (search/filter/sort/paginate), `GET /api/doctors/:id`, `GET /api/doctors/:id/slots`, `GET /api/departments` |
| Slots (operator) | `POST /api/slots`, `GET /api/slots/mine`, `PATCH /api/slots/:id`, `DELETE /api/slots/:id` |
| Appointments | `POST /api/appointments`, `GET /api/appointments/mine`, `PATCH /api/appointments/:id/cancel`, `GET /api/appointments/queue`, `PATCH /api/appointments/:id/status`, `POST /api/appointments/:id/prescription` |
| Payments | `POST /api/payments/init`, `POST /api/payments/mock/confirm`, `GET/POST /api/payments/success\|fail\|cancel`, `POST /api/payments/ipn`, `GET /api/payments/mine`, `GET /api/payments/:transactionId` |
| Analytics (operator) | `GET /api/analytics/operator` |
| Admin | `GET /api/admin/analytics`, `GET/PATCH /api/admin/users[/:id]`, `GET /api/admin/doctors`, `PATCH /api/admin/doctors/:id/verify`, `POST/PATCH/DELETE /api/admin/departments[/:id]`, `GET /api/admin/bookings`, `GET /api/admin/transactions` |
| AI | `POST /api/ai/triage` |
| Upload | `POST /api/upload/image` (base64 → ImgBB, 503 when `IMGBB_API_KEY` unset) |
| Patient extras | `GET/POST/DELETE /api/wishlist[/:doctorId]`, `POST /api/support`, `POST /api/reviews` |

All errors are JSON: `{ "message": "..." }` with a proper HTTP status code.

## Technical challenges

### 1. MongoDB aggregation for operator analytics
`GET /api/analytics/operator` (`src/routes/analytics.ts`) runs four aggregation pipelines instead of loading documents into memory: `$match` on the doctor, `$group` to compute total revenue (Paid appointments only, via `$cond`), completed count, monthly volume/revenue (grouping on the `YYYY-MM` prefix of the slot date) and status breakdown, then `$project` to shape the response and `$sort` for chart order. Average rating is aggregated from the reviews collection with `$avg` + `$round`. The admin overview reuses the same pattern for platform revenue, top specialties and monthly revenue.

### 2. Slot collision & double-booking prevention
Two layers (`src/routes/slots.ts`, `src/routes/appointments.ts`). **Collision:** before creating or editing a slot, all of the doctor's slots on that date are checked for time-window overlap (`start < existingEnd && existingStart < end`); an overlap returns `409` with a clear message. **Double-booking:** booking claims the slot atomically with `findOneAndUpdate({ _id, status: "available" }, { $set: { status: "booked" } })` — under concurrency exactly one patient wins and everyone else receives a clean `409`, so a slot can never be sold twice. Cancelling a pending appointment frees the slot again.

### 3. Role-based JWT middleware
`src/middleware/auth.ts` verifies the Bearer token, loads the user, and enforces roles per route (`requireAuth("patient")`, `requireAuth("operator")`, `requireAuth("admin")`). Missing/invalid tokens get `401`, wrong roles and suspended accounts get `403`. It guards appointments, slots, analytics, payments, wishlist/reviews and every `/api/admin/*` route. Doctor identity for slot/queue operations is always derived from the token, never trusted from the request body.

### 4. Compound query, filtering, sorting & pagination
`GET /api/doctors` (`src/routes/doctors.ts`) builds a single compound MongoDB filter from any combination of free-text search (`$or` regex across five fields), department, city and fee range (`$gte`/`$lte`), applies one of four sort orders, and paginates with `.skip((page - 1) * limit).limit(limit)`, returning `{ doctors, total, page, pages }`. Only verified + approved doctors match, and each result is enriched with its next available slot in one extra batched query (no N+1).

## Project structure

```
src/
  index.ts            # entrypoint: connect DB, auto-seed if empty, listen
  app.ts              # Express app, CORS, route mounting, health
  config.ts           # env configuration
  db.ts               # Atlas or in-memory MongoDB connection
  models/             # User, Doctor, Department, Slot, Appointment,
                      # Transaction, Review, SupportTicket, Wishlist
  middleware/         # JWT role auth, JSON error/404 handlers
  routes/             # auth, doctors, slots, appointments, payments,
                      # analytics, admin, ai, misc (wishlist/support/reviews)
  seed/               # demo dataset + `npm run seed` runner
  utils/              # helpers, doctor response shaping
```

## Known limitations

- `GET /api/stats` returns real platform counts; `GET /api/config/status` reports which integrations (SSLCommerz/Google/ImgBB/Gemini) are configured — booleans only, no secrets. Unpaid Pending bookings expire after 30 minutes and free their slot.
- Without SSLCommerz store credentials the payment flow uses the demo checkout (test mode, no real money); add sandbox credentials to exercise the real gateway.
- Rate limiting is in-memory per instance (fine for a single free-tier instance).
- JWT sessions last 7 days and are stored client-side; there is no server-side revocation list.
