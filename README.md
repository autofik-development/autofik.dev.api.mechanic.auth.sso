# Autofik Mechanic SSO API

Mechanic-only authentication and profile service for the Autofik platform.
It supports Telegram/SMS OTP login, Authentik OAuth2/OIDC, session lifecycle,
mechanic profiles, skills, locations, and KYC documents.

## Quick start

```bash
npm install
cp .env.example .env
npm run db:reset
npm run dev
```

The API listens on `http://localhost:4000` by default. All application routes
are under `/api/mechanic`; the only other route group is `/webhook`.

## Required configuration

The mechanic Authentik application uses these variables:

```env
AUTHENTIK_URL=https://your-authentik-instance.com
AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID=your_client_id
AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET=your_client_secret
AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI=http://localhost:4000/api/mechanic/auth/callback
AUTHENTIK_MECHANIC_FREELAND_APP_SLUG=authentik-mechanic-freeland
AUTHENTIK_API_TOKEN=your_api_token
AUTHENTIK_SCOPE=openid profile offline_access
# Live link: how often (ms) to check Authentik's /-/health/live/. Each check
# keeps the pooled connection open, so keep it below the shortest idle timeout
# of any proxy between this service and Authentik. /health reports the result
# as `authentik: connecting | connected | disconnected`. Default 20000.
AUTHENTIK_HEARTBEAT_INTERVAL_MS=20000
```

### Verify response cache

`GET /verify-profile`, `/info`, `/verify-billing/token` and
`/verify-billing/profile` keep their 200 responses in memory on each pod, keyed
by a hash of the bearer token, the language and the `service-code` header. A
repeat call within the TTL skips token checks, Redis and Postgres. A write by
the mechanic (or an admin rating or KYC status change for them) drops their
entries on the pod that handled it; other pods may serve the old response for
up to the TTL.

```env
VERIFY_CACHE_TTL_SECONDS=5        # 0 turns the cache off
VERIFY_CACHE_ENDPOINTS=verify-profile,info,verify-billing-token,verify-billing-profile
VERIFY_CACHE_MAX_ENTRIES=10000    # ~2 KB each
```

### Request logging

Every 4xx, every 5xx not already logged, and every request slower than
`SLOW_REQUEST_MS` (default 1000) logs one `[request]` line with the route, the
error code and, when an auth guard refused it, the reason (`jwt_expired`,
`token_revoked`, `session_not_found`, ...). An expired or revoked access token
also logs `old access token rejected` with how old it was; other JWT failures
log `JWT verification failed`. Unknown routes answer a JSON `NOT_FOUND` 404.

The remaining settings cover PostgreSQL, Redis, Telegram Gateway, Plasgate
SMS, MinIO/S3, OneSignal, CORS, and OpenTelemetry. See `.env.example` for the
complete list.

## Authentication model

Authentik issues the short-lived access JWT. The API stores a mechanic-bound
session UUID as the refresh token and validates both token types against the
mechanic session record. Session and access-token bindings are kept in Redis so
logout and token rotation take effect immediately.

## Main endpoints

- `POST /api/mechanic/otp/request` and `/otp/verify`
- `POST /api/mechanic/otp/sms/request` and `/otp/sms/verify`
- `GET /api/mechanic/auth/start` and `/auth/callback`
- `POST /api/mechanic/token/refresh`, `/logout`, and `/logout/all`
- `GET /api/mechanic/verify-profile`
- `POST /api/mechanic/account/delete`
- `PUT /api/mechanic/profile`
- `GET /api/mechanic/info` returns the average customer rating in
  `data.mechanic.avgRate` and both `ratingAvg` and `ratingCount` in
  `data.mechanic.rate`. Without a rating record, `avgRate` and `rate` are both `null`.
- `PUT /api/mechanic/skill-service`, `/location`, and `/verify-document`
- `GET /health`

## Account deletion

`POST /api/mechanic/account/delete` takes `{ "reason": "..." }` (required, up to
500 characters) from a fully verified session. Accounts younger than 30 days get
`403` with `data.canDeleteAt`.

The API keeps a record in `deleted_mechanic` (identifiers, phone number, name,
reason, dates) and deletes the mechanic and all related rows. It then deletes the
mechanic app's tokens and sessions in Authentik. The Authentik user is kept,
because the same phone number may also be a customer. Profile images and KYC
files are deleted from storage last; this needs `s3:ListBucket` and
`s3:DeleteObject`. Authentik or storage failures are logged and do not undo the
deletion.

To test with a younger account, set `ACCOUNT_DELETE_MIN_AGE_MINUTES`.

Production does not synchronize the schema, so create the table before deploying:

```sql
CREATE TABLE deleted_mechanic (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  mechanic_uuid uuid NOT NULL,
  mechanic_id varchar(8),
  authentik_id varchar(255),
  phone_number varchar(20) NOT NULL,
  full_name varchar(100),
  reason varchar(500) NOT NULL,
  account_created_at timestamptz NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "PK_c76542b389075b5f7828f7caaa3" PRIMARY KEY (id)
);
```

## Development commands

```bash
npm run build
npm run lint
npm run test:unit
npm run test:integration
npm run db:migrate
npm run db:seed
```

Load tests in `load-test/` exercise the mechanic journey only.
