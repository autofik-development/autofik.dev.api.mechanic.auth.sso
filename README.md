# Autofik SSO API

Single Sign-On authentication service for the Autofik platform. Supports OTP login via Telegram and SMS, OAuth2 via Authentik, user profile management, and vehicle CRUD.

---

## Tech Stack

- **Runtime:** Node.js 18+, TypeScript, Express
- **Identity Provider:** Authentik (OAuth2/OIDC, JWKS)
- **Database:** PostgreSQL + TypeORM
- **Cache / OTP state:** Redis
- **OTP channels:** Telegram Gateway (primary), Plasgate SMS (fallback)
- **Storage:** MinIO / S3-compatible (profile images)
- **Tracing:** OpenTelemetry → Jaeger

---

## Prerequisites

| Requirement | Notes |
|---|---|
| Node.js 18+ | |
| PostgreSQL 15+ | Local or remote |
| Redis | Local or remote |
| Authentik instance | OAuth2 app configured |
| Telegram Gateway token | See [Telegram Gateway Setup](#telegram-gateway-setup) |
| Plasgate API keys | SMS fallback |
| MinIO / S3 bucket | Profile image uploads |

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and fill environment
cp .env.example .env

# 3. Start PostgreSQL + Redis (Docker)
docker run -d --name autofik-pg \
  -e POSTGRES_DB=sso_db -e POSTGRES_USER=sso_user -e POSTGRES_PASSWORD=sso_password \
  -p 5432:5432 postgres:16-alpine

docker run -d --name autofik-redis -p 6379:6379 redis:7-alpine

# 4. Set up database
npm run db:reset       # create + migrate + seed

# 5. Start the server
npm run dev            # http://localhost:4000
```

---

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```env
# Server
PORT=4000
NODE_ENV=development

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=sso_db
DB_USER=sso_user
DB_PASSWORD=sso_password
DB_SSL=false

# Redis
REDIS_URL=redis://localhost:6379

# Authentik
AUTHENTIK_URL=https://your-authentik-instance.com
AUTHENTIK_CLIENT_ID=your_client_id
AUTHENTIK_CLIENT_SECRET=your_client_secret
AUTHENTIK_REDIRECT_URI=http://localhost:4000/api/user/auth/callback
AUTHENTIK_API_TOKEN=your_api_token
AUTHENTIK_APP_SLUG=autofik
AUTHENTIK_SCOPE=openid profile autofik

# Telegram Gateway OTP
TELEGRAM_GATEWAY_TOKEN=your_telegram_gateway_token
TELEGRAM_GATEWAY_TTL=300
TELEGRAM_GATEWAY_TEST=false   # true = test mode, code is always 12345, no real messages sent

# Telegram Bot API KYC submission notifications
TELEGRAM_BOT_TOKEN=your_telegram_bot_token
# Telegram channel chat ID and topic/thread ID used for KYC notifications.
TELEGRAM_CHAT_ID=your_telegram_chat_id
TELEGRAM_MESSAGE_THREAD_ID=your_telegram_message_thread_id

# Plasgate SMS (fallback)
SMS_OTP_COOLDOWN_SECONDS=60   # minimum seconds between SMS OTP attempts per phone
PLASGATE_PRIVATE_KEY=your_private_key
PLASGATE_SECRET_KEY=your_secret_key
PLASGATE_SENDER=SMS OTP

# Authentik SMS webhook (shared secret)
AUTHENTIK_SMS_WEBHOOK_TOKEN=generate-a-strong-random-secret

# OneSignal push (KYC approved/rejected → mechanic app). Optional: empty = no push.
# Targets external_id = the mechanic's uuid, which the app passes to OneSignal.login().
ONESIGNAL_APP_ID=your_onesignal_app_id
ONESIGNAL_API_KEY=your_onesignal_rest_api_key

# MinIO / S3
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=minioadmin
S3_SECRET_ACCESS_KEY=minioadmin
S3_BUCKET_NAME=autofik-uploads
S3_FORCE_PATH_STYLE=true

# CORS
CORS_ORIGIN=http://localhost:3000,http://localhost:5173

# Jaeger / OpenTelemetry tracing
JAEGER_ENABLED=true
JAEGER_SERVICE_NAME=autofik-sso-service
JAEGER_EXPORTER_OTLP_ENDPOINT=http://localhost:4318/v1/traces
JAEGER_SAMPLE_RATIO=1
```

---

## Distributed Tracing (Jaeger / OpenTelemetry)

Requests are traced end-to-end (HTTP → Express routes → Postgres/Redis calls) with [OpenTelemetry](https://opentelemetry.io/), exported over OTLP to Jaeger.

```bash
# Start a local Jaeger instance (UI + OTLP receiver)
docker compose -f docker/docker-compose.yaml up jaeger

# Then browse traces at:
# http://localhost:16686
```

- `JAEGER_ENABLED=false` turns span export off; W3C trace context (`traceparent`) is still passed through, so a trace from the gateway is not cut in two here. Tracing is always off when `NODE_ENV=test`.
- `JAEGER_EXPORTER_OTLP_ENDPOINT` points at Jaeger's OTLP/HTTP receiver (protobuf) — swap it for any other OTLP-compatible collector.
- `JAEGER_SAMPLE_RATIO` (0–1, clamped; unparseable means 1) controls what fraction of traces *started here* are kept. A request carrying the gateway's `traceparent` follows the gateway's sampling decision.
- The `/health` and `/api-docs` endpoints are excluded from tracing to avoid noise from health checks.

**One trace across services.** The SOS internal gateway (`autofik-sos-gateway`) and the SOS service (`autofik-sos-service`) use the same four `JAEGER_*` variables and W3C `traceparent`/`tracestate`/`baggage` propagation (set explicitly in `src/tracing.ts`). A request through the gateway therefore shows up in Jaeger as one trace: the gateway's `sso verify-token` / `sso profile` calls have this service's server spans under them, and the SOS request follows in the same trace.

**What never reaches Jaeger.** Query-string values are replaced with `REDACTED` before export (the OAuth callback's `code`/`state`, Authentik's `?username=` lookups); Redis spans record the command name only, because keys embed phone numbers; Authentik span names use a path template, not the raw path. No request headers are recorded. Verified requests carry `enduser.id` (the opaque account UUID) and `enduser.role` on the server span. Error responses are logged with the request's `trace_id`/`span_id`.

---

## npm Scripts

```bash
npm run dev            # start with ts-node
npm run build          # tsc → dist/
npm start              # alias of dev
npm test               # vitest (single pass)
npm run test:watch     # vitest watch
npm run lint           # eslint src/ --max-warnings 0
npm run lint:fix
npm run format         # prettier --write
npm run db:create      # create schema
npm run db:migrate     # run migrations
npm run db:seed        # seed data
npm run db:reset       # create + migrate + seed
```

---

## Project Structure

```
src/
├── app.ts                    # Express bootstrap + env validation
├── config/                   # DB, Redis, MinIO, Authentik, SMS clients
├── controller/               # Thin request handlers (parse → service → response)
├── database/                 # Migration and seed scripts
├── entities/                 # TypeORM entities
├── enum/                     # Shared enums (re-exported via index.ts)
├── middleware/
│   └── userMiddleware.ts     # requireAuth (UUID session + Authentik JWT paths)
├── repositories/             # TypeORM repository wrappers
├── routers/
│   ├── user.ts               # /api/user/* routes
│   └── webhooks.ts           # /webhook/* routes
├── services/                 # Business logic
├── swaggerApiDoc/            # OpenAPI 3.0 spec (openapi.yaml)
└── utils/                    # AuthError, ApiResponse, SessionServiceUtiles, etc.
```

---

## Authentication Model

Every response from the API is wrapped in a standard envelope:

```json
{
  "status": "success",
  "message": "...",
  "code": "SOME_CODE",
  "data": { ... }
}
```

### Tokens

| Token | What it is | Used for | Lifetime |
|---|---|---|---|
| `accessToken` | Authentik-signed JWT | `Authorization: Bearer` on all protected endpoints | ~30 min |
| `refreshToken` | Session UUID (`verify_token.id`) | `Authorization: Bearer` on `POST /token/refresh` | 30 days |

**The backend never signs its own JWTs.** `accessToken` is issued directly by Authentik and verified via JWKS. `refreshToken` is a UUID that maps to a session row in the database.

### requireAuth middleware

Accepts two Bearer token shapes:

1. **UUID** → looked up in `verify_token` (must be `status=SUCCESS` and `expiresAt > NOW()`)
2. **Authentik JWT** → verified via JWKS, then cross-checked that an active session exists for the user

Both paths enforce session expiry and reject revoked (logged-out) sessions.

---

## API Reference

**Base path:** `http://localhost:4000/api/user`

---

### Telegram OTP

#### `POST /otp/request`

Sends a 6-digit OTP to the user's Telegram app.

**Body:**
```json
{ "phone": "+628123456789" }
```

**Response `200`:**
```json
{
  "status": "success",
  "code": "REQUEST_OTP_SUCCESS",
  "data": {
    "status": "pending",
    "requestId": "abc123"
  }
}
```

Save `requestId` — pass it back in the verify step.

---

#### `POST /otp/verify`

Verifies the OTP. Creates the user on first login, issues a session token pair.

**Body:**
```json
{
  "phone": "+628123456789",
  "code": "123456",
  "requestId": "abc123",
  "deviceId": "client-uuid"
}
```

`code` and either `phone` or `requestId` are required. `deviceId` is optional (auto-generated if omitted).

**Response `200`:**
```json
{
  "status": "success",
  "code": "OTP_VERIFY_SUCCESS",
  "data": {
    "status": "success",
    "state": "login",
    "isNewUser": false,
    "user": {
      "id": "uuid",
      "phoneNumber": "+628123456789",
      "role": "user",
      "profile": {
        "username": "john_doe",
        "profileImage": "https://...",
        "gender": "MALE",
        "dob": "1995-06-15"
      }
    },
    "accessToken": "eyJ...",
    "accessTokenExpiresAt": "2026-07-11 07:21:33 UTC",
    "refreshToken": "f3a1c9e2-8b4d-4a7e-9c1a-2d3e4f5a6b7c"
  }
}
```

| Field | Notes |
|---|---|
| `state` | `register` (new user, or an existing user who hasn't finished profile setup — send to profile setup), `resume_onboarding` (profile setup is done but no vehicle yet — send to vehicle setup), `login` (profile and vehicle both done) |
| `accessToken` | Send as `Authorization: Bearer <accessToken>` on all protected endpoints |
| `refreshToken` | Session UUID — store securely, use only to call `POST /token/refresh` |

---

#### `POST /otp/resend/telegram`

Resends OTP via Telegram to the same phone.

**Body:** `{ "phone": "+628123456789" }`

---

### SMS OTP

#### `POST /otp/sms/request`

Sends a 6-digit OTP via SMS (Plasgate).

**Body:** `{ "phone": "+628123456789" }`

**Response `200`:** same shape as Telegram OTP request.

---

#### `POST /otp/sms/verify`

Verifies the SMS OTP. Same request/response shape as `POST /otp/verify`.

---

#### `POST /otp/resend/sms`

Resends OTP via SMS. **Body:** `{ "phone": "+628123456789" }`

---

### OAuth2 (Authentik)

#### `GET /auth/start`

Returns the Authentik authorization URL.

**Query:** `?deviceId=<optional-uuid>`

**Response `200`:**
```json
{ "data": { "authUrl": "https://authentik.example.com/..." } }
```

---

#### `GET /auth/callback`

OAuth2 redirect target. Exchanges the authorization code for tokens, creates/finds the user, and returns the same token pair as OTP verify.

---

### Session

#### `POST /token/refresh`  `🔒 requireAuth`

Gets a new `accessToken` using the `refreshToken`. Send the `refreshToken` UUID as the Bearer header — **no request body**.

**Header:** `Authorization: Bearer <refreshToken>`

**Response `200`:**
```json
{
  "status": "success",
  "code": "TOKEN_REFRESH_SUCCESS",
  "data": {
    "status": "success",
    "state": "refresh",
    "accessToken": "eyJ...",
    "accessTokenExpiresAt": "2026-07-11 08:00:00 UTC"
  }
}
```

---

#### `POST /logout`  `🔒 requireAuth`

Revokes the session and invalidates both tokens.

**Header:** `Authorization: Bearer <refreshToken>`

**Response `200`:**
```json
{
  "status": "success",
  "code": "LOGOUT_SUCCESS",
  "data": { "sessionId": "f3a1c9e2-..." }
}
```

After logout, any request using the old `accessToken` or `refreshToken` returns `401`.

---

### Profile

#### `GET /verify-profile`  `🔒 requireAuth`

Returns the authenticated user's profile after the user has completed the
profile setup step (username and profile image) and added a vehicle. Otherwise
it returns `401` with `profile not complete`.

**Response `200`:**
```json
{
  "data": {
    "user": {
      "id": "uuid",
      "phoneNumber": "+628123456789",
      "role": "user",
      "profile": {
        "username": "john_doe",
        "profileImage": "https://...",
        "gender": "MALE",
        "dob": "1995-06-15"
      }
    }
  }
}
```

---

#### `PUT /profile`  `🔒 requireAuth`

Updates the user's profile. Accepts `multipart/form-data` (with `image` file) or `application/json` (without image).

**Body (JSON):**
```json
{
  "username": "john_doe",
  "gender": "MALE",
  "dob": "1995-06-15"
}
```

| Field | Values |
|---|---|
| `gender` | `MALE` \| `FEMALE` \| `OTHER` |
| `dob` | `YYYY-MM-DD` |

**Body (multipart):** add `image` field with the image file (JPEG or PNG).

---

### Vehicles

All vehicle endpoints require `🔒 requireAuth`.

#### `GET /vehicles` — list all vehicles for the user

#### `POST /vehicles` — create a vehicle

**Body:**
```json
{
  "carBrand": "Toyota",
  "carModel": "Camry",
  "carModelYear": "2022",
  "fuelType": "petrol"
}
```

`fuelType`: `petrol` | `diesel` | `hybrid` | `electric`

#### `GET /vehicles/:id` — get one vehicle

#### `PATCH /vehicles/:id` — update a vehicle (partial fields)

#### `DELETE /vehicles/:id` — delete a vehicle → `204 No Content`

---

### Webhook

#### `POST /webhook/authentik/sms`

Receives SMS delivery requests from Authentik and forwards to Plasgate. Authenticated with a static Bearer token (`AUTHENTIK_SMS_WEBHOOK_TOKEN`).

---

## Response Format

**Success:**
```json
{
  "status": "success",
  "message": "Human-readable message",
  "code": "MACHINE_CODE",
  "data": { ... }
}
```

**Failure (client error):**
```json
{
  "status": "failure",
  "message": "Human-readable message",
  "code": "ERROR_CODE",
  "error": { "code": "ERROR_CODE", "message": "..." }
}
```

**Error (server error):**
```json
{
  "status": "error",
  "message": "Internal server error",
  "code": "INTERNAL_SERVER_ERROR",
  "error": { "code": "INTERNAL_SERVER_ERROR", "message": "..." }
}
```

---

## Postman Collection

Import `postman/autofik-sso.postman_collection.json` into Postman.

Collection variables are pre-configured (`baseUrl`, `phone`, `deviceId`). Test scripts auto-capture `requestId`, `accessToken`, `refreshToken`, and `vehicleId` across requests.

**Recommended order:**
1. Health Check
2. Request Telegram OTP
3. Verify Telegram OTP ← tokens saved automatically
4. Verify Profile / Get Profile
5. Update Profile
6. Create Vehicle ← vehicleId saved automatically
7. Refresh Token ← new accessToken saved automatically
8. Logout

---

## Database Schema

### `users`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | Primary key |
| `phone_number` | varchar | E.164 format |
| `role` | enum | `user` \| `admin` \| `mechanic` \| `garage` |
| `login_type` | enum | `telegram` \| `phone` \| `email` \| `facebook` |
| `user_status` | enum | `active` \| `pending` \| `suspended` |
| `authentik_user_id` | varchar | Authentik subject (nullable) |
| `last_login` | timestamp | |

### `verify_token` (sessions)
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | Primary key — returned to clients as `refreshToken` |
| `user_id` | uuid | FK → users |
| `device_id` | uuid | FK → devices |
| `status` | enum | `success` \| `unauth` |
| `refresh_token` | varchar | Authentik OAuth2 refresh token (internal) |
| `expires_at` | timestamp | 30 days from login — enforced on every request |
| `otp_verify` | boolean | OTP step completed |
| `profile_verify` | boolean | Profile setup completed |

### `user_profiles`
| Column | Type |
|---|---|
| `user_id` | uuid (FK) |
| `username` | varchar (nullable) |
| `profile_image` | varchar (nullable) |
| `gender` | enum (`MALE` \| `FEMALE` \| `OTHER`) |
| `dob` | date (nullable) |

### `verify_otp`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `user_id` | uuid (nullable) | Linked after OTP success |
| `channel` | enum | `otp_telegram` \| `otp_sms` |
| `otp_token` | varchar | Telegram Gateway `request_id` or internal token |
| `verified` | boolean | |
| `otp_token_exp` | timestamp | |

---

## Security

- Sessions have a **30-day server-side expiry** enforced on every request (`expires_at` column)
- Logout revokes both the Authentik access token and OAuth2 refresh token, and invalidates the session row — the JWT becomes unusable immediately
- `POST /token/refresh` requires authentication — callers can only refresh their own session
- The backend never signs JWTs; all tokens are Authentik-issued and JWKS-verified
- OTP codes are cached in Redis with TTL; replay is not possible after verification

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `ECONNREFUSED 5432` | PostgreSQL not running. Start it or run `docker start autofik-pg` |
| `ECONNREFUSED 6379` | Redis not running. Run `docker start autofik-redis` |
| `401 INVALID_TOKEN` after logout | Expected — the session is revoked. Log in again to get new tokens |
| `401 INVALID_TOKEN` with valid-looking UUID | Session may be expired (`expires_at` passed). Log in again |
| Telegram OTP not arriving | Check `TELEGRAM_GATEWAY_TOKEN`, account balance, and phone number format (E.164) |
| `502 AUTHENTIK_ERROR` on OTP verify | Authentik is unreachable or `AUTHENTIK_URL` / `AUTHENTIK_API_TOKEN` is wrong |
| Migration errors | Run `npm run db:reset`, check DB user permissions |

---

## License

ISC
