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
```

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
- `GET/PUT /api/mechanic/profile` and `/verify-profile`
- `GET /api/mechanic/info`
- `PUT /api/mechanic/skill-service`, `/location`, and `/verify-document`
- `GET /api/mechanic/verify-token`
- `GET /health`

Interactive API documentation is served at `/api-docs` in development.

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
