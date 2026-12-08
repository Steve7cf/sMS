# School Management System

A multi-tenant school management platform built with **Node.js, Express 5, MongoDB (Mongoose), and EJS**. One deployment serves many schools. Each school is isolated by subdomain (`stmarys.example.com`) and configured through data, not code.

## Contents

- [What's built](#whats-built)
- [Quick start](#quick-start)
- [First run: your first school](#first-run-your-first-school)
- [Running MongoDB](#running-mongodb)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [API reference](#api-reference)
- [Roles and permissions](#roles-and-permissions)
- [Using the API from a browser](#using-the-api-from-a-browser)
- [How multi-tenancy is enforced](#how-multi-tenancy-is-enforced)
- [Project structure](#project-structure)
- [Adding a feature module](#adding-a-feature-module)
- [Security](#security)
- [Testing](#testing)
- [Deployment notes](#deployment-notes)
- [Not built yet](#not-built-yet)

## What's built

- **Platform:** school provisioning with presets (grading scale, settings), suspend/activate, platform admins on `admin.<base-domain>`
- **Access:** login, logout, password change, account lockout, role-based permissions, audit log
- **Academic setup:** academic years, terms, classes and streams, subjects, subject-to-class assignment
- **People:** students (auto-numbered, promotion, graduation), staff, user accounts
- **Attendance:** bulk marking per class per day, summaries and rates
- **Assessment:** configurable grading scales, exams, marks entry with server-computed grades, class ranking, per-student report data
- **Finance:** fee structures, bulk invoice generation, payments with receipts, voiding, defaulters list
- **Communication:** announcements targeted by role
- **Dashboard:** role-aware overview (people, today's attendance, fee collection)
- **Platform quality:** CSRF, rate limiting, strict headers, input sanitizing, request IDs, graceful shutdown, health probes
- **Interface:** server-rendered pages on the platform host and on each school host. Light, dark, and auto follow the browser. Each school stores its own colour finish in settings.

## Quick start

Requirements: Node.js 20.11+, MongoDB 6+ (see [Running MongoDB](#running-mongodb)), npm or pnpm.

```bash
npm install                    # or: pnpm install
cp .env.example .env           # Windows PowerShell: copy .env.example .env
```

Generate two different secrets and paste them into `.env` as `SESSION_SECRET` and `CSRF_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Build the database indexes once (they include the unique constraints that protect your data), then start:

```bash
npm run sync-indexes
npm run dev
```

You should see `MongoDB connected`, `Modules mounted`, then `Server listening`.

## First run: your first school

**1. Create a platform admin** (you, the operator). The password comes from environment variables so it never lands in shell history:

```powershell
# PowerShell
$env:ADMIN_NAME="Your Name"; $env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="a-long-passphrase-123"
npm run create-admin
```

```bash
# bash
ADMIN_NAME="Your Name" ADMIN_EMAIL=you@example.com ADMIN_PASSWORD="a-long-passphrase-123" npm run create-admin
```

**2. Log in on the platform host** (`http://admin.localhost:3000` when `BASE_DOMAIN=localhost`) and create a school:

```
POST /api/v1/auth/login
POST /api/v1/platform/schools
{
  "name": "St Mary's Secondary",
  "subdomain": "stmarys",
  "preset": "tz-secondary",
  "admin": { "name": "Head Admin", "email": "admin@stmarys.test", "password": "a-long-passphrase-123" }
}
```

Presets: `tz-secondary`, `tz-primary`, `blank`. A preset only fills the school's own settings and default grading scale, and the school can edit all of it. Check the grade boundaries against current national rules before relying on them.

**3. Log in as that school's admin** at `http://stmarys.localhost:3000/api/v1/auth/login`. Browsers resolve `*.localhost` to your machine, so no hosts-file edits are needed.

**4. Set up the school, in this order:**

1. `POST /academic-years`, then `POST /academic-years/:id/set-current`
2. `POST /terms`
3. `POST /classes` and `POST /subjects`
4. `POST /staff`, then `POST /class-subjects` (which subjects each class takes, and who teaches them)
5. `POST /users` for teachers and the accountant
6. `POST /students`

(All paths are under `/api/v1`.) You can call these from a REST client such as Postman or Bruno. Remember the [CSRF step](#using-the-api-from-a-browser).

## Running MongoDB

If you see `ECONNREFUSED 127.0.0.1:27017`, MongoDB is not running. Pick one:

**Local install (Windows)**

```powershell
net start MongoDB                      # Administrator terminal
# or manually:
mkdir D:\data\db
mongod --dbpath D:\data\db
```

**Docker**

```bash
docker run -d --name sms-mongo -p 27017:27017 -v sms-mongo-data:/data/db mongo:7
docker start sms-mongo                 # on later days
```

**MongoDB Atlas (hosted, free tier):** create a cluster, allow your IP, create a database user, then set `MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/sms` (URL-encode special characters in the password).

## Environment variables

Validated at startup with Zod. The app refuses to start if anything required is missing or weak.

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development`, `test`, or `production` |
| `PORT` | no | `3000` | HTTP port |
| `HOST` | no | `0.0.0.0` | Bind address |
| `MONGO_URI` | yes | none | MongoDB connection string |
| `SESSION_SECRET` | yes | none | 32+ characters |
| `CSRF_SECRET` | yes | none | 32+ characters, different from the session secret |
| `BASE_DOMAIN` | no | `localhost` | Schools resolve as `<school>.BASE_DOMAIN` |
| `TRUST_PROXY` | no | `0` | Reverse proxies in front of the app (nginx or Cloudflare = `1`) |
| `CORS_EXTRA_ORIGINS` | no | empty | Comma-separated origins allowed to call `/api` |
| `LOG_LEVEL` | no | `info` | `fatal` to `trace`, or `silent` |
| `SHUTDOWN_TIMEOUT_MS` | no | `10000` | Max wait for graceful shutdown |

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start with auto-restart on file changes |
| `npm start` | Start for production |
| `npm run sync-indexes` | Build/update all indexes. **Run after every deploy that changes a schema.** |
| `npm run create-admin` | Create or reset a platform admin (reads `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`) |
| `npm run test:e2e` | End-to-end API test (needs a MongoDB; **drops** the `MONGO_URI` database) |

`autoIndex` is off in production on purpose, so without `sync-indexes` the unique constraints (emails, student numbers, invoice numbers) would not exist.

## API reference

Base path `/api/v1`. All responses are `{ "success": true, "data": ..., "meta": ... }` or `{ "success": false, "error": { "code", "message", "requestId" } }`.

**Lists** accept `page`, `limit` (max 100), `sort` (`-field` for descending, only fields the endpoint lists), `q` (prefix search), plus the filters shown.

### Auth (any host)

| Method and path | Purpose |
|---|---|
| `GET /csrf-token` | Get a CSRF token (required for every non-GET request) |
| `POST /auth/login` | `{ email, password }`. Returns `csrfToken`: use it from now on |
| `POST /auth/logout` | End the session |
| `GET /auth/me` | Current user, school, and permissions |
| `POST /auth/change-password` | `{ currentPassword, newPassword }` |

### Platform (`admin.<base-domain>` only)

| Method and path | Purpose |
|---|---|
| `GET /platform/schools` | List schools (`q`, `status`) |
| `POST /platform/schools` | Create a school with settings, grading scale and first admin |
| `GET /platform/schools/:id` | One school |
| `PATCH /platform/schools/:id` | Update name, plan, features, or `status` (`active` or `suspended`). Takes effect immediately |

### School API (on `<school>.<base-domain>`)

| Resource | Endpoints | Filters |
|---|---|---|
| **users** | `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password` | `role`, `status` |
| **settings** | `GET /settings`, `PUT /settings` | |
| **academic-years** | CRUD, `POST /:id/set-current` | |
| **terms** | CRUD, `POST /:id/set-current` | `academicYearId` |
| **classes** | CRUD | |
| **subjects** | CRUD | `type` |
| **class-subjects** | CRUD | `classId`, `subjectId`, `teacherId` |
| **students** | CRUD, `POST /students/promote` | `classId`, `status`, `gender` |
| **staff** | CRUD | `status` |
| **attendance** | `POST /attendance/mark`, `GET /attendance`, `GET /attendance/summary` | `classId`/`studentId`, `date`, `from`, `to` |
| **grading-scales** | CRUD, `POST /:id/set-default` | |
| **exams** | CRUD, `POST /:id/publish`, `POST /:id/unpublish` | `termId`, `classId`, `type`, `published` |
| **results** | `POST /results/bulk`, `GET /results`, `GET /results/ranking?examId=`, `GET /results/report/:studentId?examId=` | `examId`, `studentId`, `subjectId`, `classId` |
| **fee-structures** | CRUD | `termId`, `classId` |
| **invoices** | `POST /invoices/generate`, `GET /invoices`, `GET /invoices/defaulters`, `GET /invoices/:id`, `POST /invoices/:id/void` | `studentId`, `termId`, `classId`, `status` |
| **payments** | `POST /payments`, `GET /payments`, `GET /payments/:id`, `POST /payments/:id/void` | `invoiceId`, `studentId`, `method`, `status`, `from`, `to` |
| **announcements** | CRUD | |
| **dashboard** | `GET /dashboard` | |
| **audit-logs** | `GET /audit-logs` (read-only) | `entity`, `entityId`, `userId`, `action`, `from`, `to` |

"CRUD" means `GET /`, `GET /:id`, `POST /`, `PATCH /:id`, `DELETE /:id`. Deletes are soft deletes.

### Behaviors worth knowing

- **Server-controlled fields.** `schoolId`, `studentNo`, `staffNo`, invoice and receipt numbers, fee totals, grades and percentages are always computed on the server. Client-supplied values are ignored.
- **Marks entry** (`POST /results/bulk`) computes percentage and grade from the exam's grading scale, rejects marks above the exam maximum, rejects subjects the class does not take, and is safe to repeat (it updates). Once marks exist, an exam's maximum, class and grading scale are locked. A published exam can only be changed by an admin.
- **Invoices** are generated from a fee structure and are idempotent: re-running skips students who already have one. Amounts are whole currency units (suits TZS, KES, UGX). For decimal currencies, store minor units.
- **Payments** never overpay: the invoice update is a single conditional atomic operation, so simultaneous payments cannot push a balance below zero. Voiding a payment restores the balance and keeps the receipt, marked void. Financial records are never deleted.
- **Attendance** marking is an upsert, so re-submitting a day corrects it. Future dates are rejected.

## Roles and permissions

Roles: `admin`, `headteacher`, `teacher`, `accountant`, `parent`, `student` (plus `superadmin` on the platform host).

| Area | admin | headteacher | teacher | accountant | parent / student |
|---|---|---|---|---|---|
| Users, settings | manage | read users | read settings | read settings | read settings |
| Academic setup (years, terms, classes, subjects) | manage | manage | read | read (years, terms, classes) | no |
| Students, staff | manage | manage | read | read students | no |
| Attendance | manage | manage | manage | no | no |
| Exams, results | manage | manage | results: manage, exams: read | no | no |
| Grading scales | manage | read | read | no | no |
| Fees, invoices, payments | manage | read | no | manage | no |
| Void invoices and payments | yes | no | no | no | no |
| Announcements | manage | manage | read | read | read |
| Audit log | read | read | no | no | no |
| Dashboard | yes | yes | no fees | yes | no |

The map lives in `src/config/permissions.js`. A deactivated user or changed role takes effect within 30 seconds.

## Using the API from a browser

Cookies are `HttpOnly`, so scripts use a CSRF token instead. Every non-GET request needs it in the `X-CSRF-Token` header (or a `_csrf` form field).

```js
const { csrfToken } = (await (await fetch('/api/v1/csrf-token')).json());

const res = await fetch('/api/v1/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
  body: JSON.stringify({ email, password }),
});
const { data } = await res.json();
// Login starts a new session, so the old token is invalid. Use data.csrfToken from here on.
```

In EJS forms: `<input type="hidden" name="_csrf" value="<%= csrfToken %>">`. Inline scripts and styles need the nonce: `<script nonce="<%= cspNonce %>">`.

In a REST client such as Postman, call `GET /csrf-token` first, keep the cookies, and add the header.

## How multi-tenancy is enforced

1. **The school comes from the host only.** `stmarys.example.com` resolves to the school "stmarys". A school ID in a request body or query string is never trusted.
2. **Sessions are host-only.** A session from one school (or from the platform host) is rejected on any other host.
3. **Every query is scoped by `schoolId`.** The shared CRUD router and every module add it.
4. **The model layer fails closed.** `src/models/plugins/tenant.js` makes any query, update, delete, or aggregation without a `schoolId` throw an error instead of running. `Student.find({})` and `Student.findById(id)` are both refused. The end-to-end test checks this.
5. **Suspended schools** are blocked immediately.

Rules when writing a new module:

- Always filter by `req.tenant.id` (or use `createCrudRouter`, which does it for you).
- Aggregations need `schoolId` as an `ObjectId` in the first `$match` stage: `toOid(req.tenant.id)`.
- Queries that use operators such as `$in` or `$gte` must wrap them with `T(...)` from `src/lib/mongo.js`, because Mongoose runs with `sanitizeFilter`.
- Do not use `.default()` in Zod create schemas (Zod 4 applies defaults on partial updates). Put defaults in the Mongoose schema.

## Project structure

```
.
├── .env.example
├── package.json
├── scripts/
│   ├── create-platform-admin.js
│   └── sync-indexes.js
├── tests/
│   └── e2e.mjs
└── src/
    ├── server.js                  # entry point: DB, HTTP server, graceful shutdown
    ├── app.js                     # createApp(): middleware stack, auto-mounts modules
    ├── config/                    # env, db, logger, constants, permissions
    ├── lib/                       # crudRouter, validators, mongo helpers, passwords, sequences, cache
    ├── middleware/                # tenant, auth (authenticate/guard), sanitize, errorHandler
    ├── models/                    # School, system, academic, people, assessment, finance
    │   └── plugins/tenant.js      # schoolId + soft delete + fail-closed guard
    ├── services/                  # audit, grading, schools (provisioning)
    ├── presets/                   # starter settings and grading scales
    ├── modules/                   # one folder per resource, each with routes.js (auto-mounted)
    ├── views/pages/error.ejs
    └── public/
```

## Adding a feature module

Create `src/modules/<name>/routes.js`. It is mounted automatically; `app.js` needs no change. Most resources are a few lines with the shared router:

```js
// src/modules/houses/routes.js
import { z } from 'zod';
import { House } from '../../models/academic.js';
import { createCrudRouter } from '../../lib/crudRouter.js';

export const mountPath = '/api/v1/houses';

export default createCrudRouter({
  resource: 'houses',                       // permissions become houses:read / houses:write
  Model: House,
  createSchema: z.object({ name: z.string().trim().min(1).max(50) }),
  searchFields: ['name'],
  sortable: ['createdAt', 'name'],
});
```

Then add `houses:*` to the roles that should have it in `src/config/permissions.js`. Custom endpoints use `guard('resource:action')` from `src/middleware/auth.js`. The shared router also supports `filterSchema`, and the hooks `beforeCreate`, `beforeUpdate`, `beforeDelete`, `buildFilter`, plus `extend(router)` for extra routes.

Optional exports in `routes.js`: `mountPath` (string or array) and `scope` (`'tenant'` default, `'platform'`, or `'public'`).

## Security

| Concern | Measure |
|---|---|
| Tenant isolation | Host-based tenant, host-only sessions, fail-closed model guard |
| Injection | Input sanitizer, Mongoose `sanitizeFilter`, Zod validation on every input |
| XSS | Strict CSP with per-request nonce, EJS escaping |
| CSRF | Double-submit token bound to the session |
| Passwords | bcrypt (cost 12), 10+ characters, constant-time-ish login, session rotated at login and password change |
| Brute force | Global limiter, login limiter per school and IP, account lockout after 5 failures |
| Authorization | Role permissions checked on every route, account status re-checked every 30s |
| Money | Atomic conditional updates, voiding instead of deleting, integer amounts |
| Audit | Who changed what, with passwords and tokens redacted; read-only API |
| Errors | No stack traces or internals in production responses |
| Transport | HSTS, `Secure` and `__Host-` cookies in production |

## Testing

```bash
npm run test:e2e
```

Starts the real app and drives it over HTTP against a real MongoDB (119 checks): platform login and school provisioning, auth and CSRF, roles, every module, concurrent payments, tenant isolation, lockout. **It drops the database in `MONGO_URI`** (default `sms_e2e`).

## Deployment notes

- Set `NODE_ENV=production`, serve over HTTPS only, and run `npm run sync-indexes` after each deploy.
- Set `TRUST_PROXY` to the number of proxies in front of the app.
- Point a wildcard DNS record (`*.example.com`) and a wildcard TLS certificate at the app.
- The rate limiter and the 30-second account cache are in memory per process. With more than one instance, use a shared store such as `rate-limit-redis`; role changes can take up to 30 seconds to reach every instance.
- Run under a supervisor (Docker, systemd, PM2). The process exits cleanly on fatal errors so it can be restarted.
- Rotate `SESSION_SECRET` by putting the new secret first in the `secret` array in `app.js`.
- Back up MongoDB on a schedule and test restores.

## Not built yet

- Parent and student self-service (a parent seeing only their own child's results and fees, a student their own)
- Restricting teachers to the classes and subjects they teach
- PDF report cards and receipts
- CSV/Excel bulk import and export
- SMS and email notifications
- Timetable, library, transport