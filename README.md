# School Management System

A multi-tenant school management platform built with **Node.js, Express 5, MongoDB (Mongoose), and EJS**. One deployment serves many schools. Each school is isolated by subdomain (`stmarys.example.com`) and configured through data, not code.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Running MongoDB](#running-mongodb)
- [Environment variables](#environment-variables)
- [Testing multi-tenancy locally](#testing-multi-tenancy-locally)
- [Project structure](#project-structure)
- [Adding a feature module](#adding-a-feature-module)
- [Security](#security)
- [Performance](#performance)
- [Health checks](#health-checks)
- [Deployment notes](#deployment-notes)
- [Roadmap](#roadmap)

## Features

Current foundation:

- Multi-tenant resolution from the request host (subdomain per school)
- Platform area for super-admin on `admin.<base-domain>`
- Server-side rendering (EJS) with a JSON API under `/api/v1`
- Session auth foundation (MongoDB-backed sessions, host-only cookies)
- CSRF protection, rate limiting, security headers, input sanitizing
- Structured logging with request IDs and secret redaction
- Auto-mounting feature modules
- Graceful shutdown and health probes

Planned modules: students, staff, attendance, exams and report cards, fees and payments, notifications, dashboards. See [Roadmap](#roadmap).

## Tech stack

| Area       | Choice                                      |
| ---------- | ------------------------------------------- |
| Runtime    | Node.js 20.11+ (ES modules)                 |
| Framework  | Express 5                                   |
| Database   | MongoDB with Mongoose 9                     |
| Views      | EJS (server-side rendered)                  |
| Sessions   | express-session + connect-mongo             |
| Validation | Zod                                         |
| Security   | helmet, csrf-csrf, express-rate-limit, cors |
| Logging    | pino + pino-http                            |

## Requirements

- Node.js **20.11 or newer**
- MongoDB 6+ (local, Docker, or Atlas)
- npm or pnpm

## Quick start

```bash
# 1. Install dependencies
npm install            # or: pnpm install

# 2. Create your environment file
cp .env.example .env   # Windows PowerShell: copy .env.example .env

# 3. Generate two secrets and paste them into .env
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# 4. Make sure MongoDB is running (see below), then start the app
npm run dev
```

You should see `MongoDB connected` followed by `Server listening`.

Scripts:

| Command       | Purpose                                 |
| ------------- | --------------------------------------- |
| `npm run dev` | Start with auto-restart on file changes |
| `npm start`   | Start for production                    |

## Running MongoDB

If you see `ECONNREFUSED 127.0.0.1:27017`, MongoDB is not running. Choose one:

**Local install (Windows)**

```powershell
net start MongoDB                      # run in an Administrator terminal
# or run it manually:
mkdir D:\data\db
mongod --dbpath D:\data\db
```

**Docker**

```bash
docker run -d --name sms-mongo -p 27017:27017 -v sms-mongo-data:/data/db mongo:7
docker start sms-mongo                 # on later days
```

**MongoDB Atlas (hosted, free tier)**

Create a cluster, add your IP under Network Access, create a database user, then set:

```
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/sms
```

URL-encode special characters in the password (`@` becomes `%40`).

## Environment variables

Configuration is validated on startup with Zod. The app refuses to start if anything required is missing or weak.

| Variable              | Required | Default       | Description                                                               |
| --------------------- | -------- | ------------- | ------------------------------------------------------------------------- |
| `NODE_ENV`            | no       | `development` | `development`, `test`, or `production`                                    |
| `PORT`                | no       | `3000`        | HTTP port                                                                 |
| `HOST`                | no       | `0.0.0.0`     | Bind address                                                              |
| `MONGO_URI`           | yes      | none          | MongoDB connection string                                                 |
| `SESSION_SECRET`      | yes      | none          | At least 32 characters                                                    |
| `CSRF_SECRET`         | yes      | none          | At least 32 characters, different from the session secret                 |
| `BASE_DOMAIN`         | no       | `localhost`   | Root domain; schools resolve as `<school>.BASE_DOMAIN`                    |
| `TRUST_PROXY`         | no       | `0`           | Number of reverse proxies in front of the app (nginx or Cloudflare = `1`) |
| `CORS_EXTRA_ORIGINS`  | no       | empty         | Comma-separated origins allowed to call `/api`                            |
| `LOG_LEVEL`           | no       | `info`        | `fatal` to `trace`, or `silent`                                           |
| `SHUTDOWN_TIMEOUT_MS` | no       | `10000`       | Max wait for graceful shutdown                                            |

## Testing multi-tenancy locally

Schools are identified by subdomain. Modern browsers resolve `*.localhost` to your machine, so no hosts-file changes are needed.

1. Set `BASE_DOMAIN=localhost` in `.env`.
2. Create a school in MongoDB (`mongosh`):

```js
use sms
db.schools.insertOne({
  name: "St Mary's Secondary",
  subdomain: "stmarys",
  status: "active",
  plan: "basic",
  features: []
})
```

3. Open `http://stmarys.localhost:3000`.

How hosts are handled:

| Host                                         | Result                      |
| -------------------------------------------- | --------------------------- |
| `localhost`                                  | Platform root (no school)   |
| `admin.localhost`                            | Platform / super-admin area |
| `stmarys.localhost`                          | School "stmarys"            |
| `unknown.localhost`                          | 404 (school not found)      |
| `www`, `api`, `app`, `static`, `cdn`, `mail` | Reserved, 404               |
| Suspended school                             | 403                         |

Tenant lookups are cached in memory for 60 seconds. After editing a school directly in the database, wait a minute or restart the app.

## Project structure

```
.
├── .env.example
├── package.json
└── src/
    ├── server.js              # Entry point: DB connect, HTTP server, graceful shutdown
    ├── app.js                 # createApp(): full middleware stack and module mounting
    ├── config/
    │   ├── env.js             # Validated, frozen environment config
    │   ├── db.js              # Mongoose connection and settings
    │   └── logger.js          # pino logger with redaction
    ├── middleware/
    │   ├── tenant.js          # Resolves the school from the host; route guards
    │   ├── sanitize.js        # Strips NoSQL operators and prototype-pollution keys
    │   └── errorHandler.js    # 404 and centralized error responses
    ├── models/
    │   └── School.js          # Tenant model
    ├── modules/               # Feature modules (auto-mounted)
    ├── views/
    │   └── pages/error.ejs
    └── public/                # Static assets
```

### Request pipeline (in order)

1. Request ID, logging, CSP nonce
2. Health probes (`/healthz`, `/readyz`)
3. Security headers (Helmet)
4. Compression and static files
5. Global rate limit
6. CORS (for `/api` only)
7. Body parsing (100 KB limit) and input sanitizing
8. Tenant resolution
9. Session
10. CSRF protection
11. Login rate limit (`/auth`, `/api/v1/auth`)
12. Feature modules
13. 404 and error handler

## Adding a feature module

Create `src/modules/<name>/routes.js`. It is mounted automatically at `/<name>` and `/api/v1/<name>`.

```js
// src/modules/students/routes.js
import { Router } from "express";

const router = Router();

router.get("/", async (req, res) => {
  // req.tenant.id is the current school. Always filter by it.
  res.json({ success: true, data: [], meta: { school: req.tenant.subdomain } });
});

export default router;

// Optional exports:
// export const scope = 'tenant';          // 'tenant' (default) | 'platform' | 'public'
// export const mountPath = ['/learners']; // override the default URLs
```

| Scope      | Who can reach it                       |
| ---------- | -------------------------------------- |
| `tenant`   | Requests on a school subdomain only    |
| `platform` | Requests on `admin.<base-domain>` only |
| `public`   | Any host that passed tenant resolution |

**Rules for every module**

- Scope every query by `schoolId` (use `req.tenant.id`). Never accept `schoolId` from the request body or query string.
- Validate input with Zod and let errors flow to the central handler (Express 5 forwards async errors automatically).
- Throw `AppError(status, message, { code })` for expected failures.
- Mongoose runs with `sanitizeFilter` on. If your own code needs operators like `$gt` on user-influenced values, wrap them with `mongoose.trusted({ ... })` deliberately.

### Error response shape

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid input",
    "requestId": "..."
  }
}
```

## Security

| Concern          | Measure                                                           |
| ---------------- | ----------------------------------------------------------------- |
| Tenant isolation | Tenant comes only from the host; session cookies are host-only    |
| Injection        | Input sanitizer plus Mongoose `sanitizeFilter` and Zod validation |
| XSS              | Strict CSP with per-request nonce; EJS escapes output by default  |
| CSRF             | Double-submit token bound to the session                          |
| Brute force      | Global limiter plus strict login limiter keyed per school and IP  |
| Clickjacking     | `frame-ancestors 'none'` and `X-Frame-Options: DENY`              |
| Transport        | HSTS in production, `Secure` and `__Host-` cookies in production  |
| Abuse            | 100 KB body limit, request timeouts, bounded parameters           |
| Secrets          | Validated at boot; passwords and cookies redacted from logs       |
| Errors           | No stack traces in production responses                           |

### Using CSRF in forms and fetch

In EJS templates:

```html
<form method="post" action="/students">
  <input type="hidden" name="_csrf" value="<%= csrfToken %>" />
  ...
</form>
```

In JavaScript (fetch):

```js
const { csrfToken } = await (await fetch("/api/v1/csrf-token")).json();

await fetch("/api/v1/students", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
  body: JSON.stringify({ name: "Amina" }),
});
```

Inline scripts and styles in templates need the nonce:

```html
<script nonce="<%= cspNonce %>">
  /* ... */
</script>
```

Requests authenticated with an `Authorization: Bearer` header skip the cookie CSRF check.

## Performance

- Static files and compression run before sessions and tenant lookup, so they cost no database work.
- Tenant records are cached for 60 seconds, including "not found" results.
- Connection pool tuned (`maxPoolSize: 20`).
- Index building is disabled in production (`autoIndex`); build indexes through migrations.
- Use `.lean()`, projections, and pagination in every module query.
- Put every compound index starting with `schoolId`.

## Health checks

| Endpoint       | Meaning                                          |
| -------------- | ------------------------------------------------ |
| `GET /healthz` | Process is alive                                 |
| `GET /readyz`  | `200` when MongoDB is connected, otherwise `503` |

Use `/healthz` for liveness and `/readyz` for readiness in Docker, Kubernetes, or your load balancer.

## Deployment notes

- Set `NODE_ENV=production` and serve over HTTPS only.
- Set `TRUST_PROXY` to the number of proxies in front of the app, so client IPs and secure cookies work correctly.
- Point a wildcard DNS record (`*.example.com`) and a wildcard TLS certificate at the app.
- The rate limiter stores counts in memory. With more than one instance, use a shared store such as `rate-limit-redis`.
- Run under a supervisor (Docker, systemd, or PM2). The app exits cleanly on fatal errors so it can be restarted.
- Rotate `SESSION_SECRET` by placing the new secret first in the `secret` array in `app.js`.
- Keep `keepAliveTimeout` above your load balancer's idle timeout (already set to 65 seconds).

## Roadmap

1. Authentication module: login, logout, password reset, roles and permissions (RBAC)
2. Academic setup: years, terms, classes, subjects
3. Students and staff
4. Attendance
5. Exams, configurable grading, report cards (PDF)
6. Fees, invoices, payments, receipts
7. Notifications (SMS and email), dashboards, audit log, backups
8. Optional modules: library, transport, timetable

## License

Add your license here.
