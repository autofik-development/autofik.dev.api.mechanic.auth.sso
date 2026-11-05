# Integration tests

Unlike `test/**/*.test.ts` (unit tests — every repository/service call to
`AppDataSource` is mocked), files in this folder exercise the **real** stack:
`createApp()` from `src/app.ts` wired to a real Postgres and Redis, through
the actual routers → middleware → controllers → services → repositories →
TypeORM. No `vi.mock()` on `AppDataSource`.

## Running locally

```bash
npm run test:integration
```

`scripts/test-integration.sh` auto-starts `docker/docker-compose.test.yaml`
(Postgres + Redis) if they aren't already running, waits on Docker's own
healthcheck (not a raw `pg_isready` — see the script's comments for why),
runs the suite, and tears down only the containers it started. If you'd
rather manage the containers yourself: `npm run test:integration:db:up` /
`npm run test:integration:db:down`, then `vitest run --config
vitest.integration.config.mts` directly.

Connection details come from `test/.env.integration` (committed — it only
holds throwaway local container credentials, never real secrets) and are
loaded by `test/integration/setupEnv.ts` before any test file imports
`src/config`.

`vitest.config.mts` (the unit config) explicitly excludes
`test/integration/**`, since its `test/**/*.test.ts` include glob would
otherwise also match these `*.integration.test.ts` files and try to run them
without the DB/mocks wired up.

## Scope and the one mocked boundary

Everything in this folder runs against the real Postgres/Redis containers —
no `vi.mock()` on `AppDataSource` or `getRedisClient`, ever. The only things
mocked are true third-party network calls, wired once in `setupEnv.ts` and
shared via `test/integration/mocks/`:

- **Authentik** (the OIDC provider) — `MechanicAuthentikServiceUtiles`
  (`src/utils/authentikUtiles.ts`) is replaced everywhere via
  `vi.mock('../../src/utils', ...)`. Configure/assert on it via
  `authentikMocks` (`mocks/authentikServiceUtiles.ts`).
- **Plasgate** (the SMS gateway) — `PlasgateSmsClient`
  (`src/config/smsGatewayConfig.ts`) is replaced via
  `vi.mock('../../src/config', ...)`. Use `smsGatewayMocks`
  (`mocks/smsGateway.ts`); for the OTP-request flow, capture the code from
  `smsGatewayMocks.sendOtp.mock.calls` rather than inventing one — a real SMS
  never round-trips the code back to the caller.
- **Telegram Gateway** needs no mock at all: `TELEGRAM_GATEWAY_TEST=true`
  (`.env.integration`) makes `MechanicOtpService` bypass it and use a fixed local
  code (`'12345'`) — see `userOtpLogin.integration.test.ts`.

Both `vi.mock` calls use `importOriginal` + spread, so every other export
from those barrels (`AppDataSource`, `getRedisClient`, `AuthentikClient`,
`TelegramGatewayClient`, etc.) stays the real thing.

Still out of scope, because they need an actual file upload / S3-Minio round
trip rather than a network call that can be stubbed at one seam:
`PUT /profile/image` (user + mechanic) and `PUT /verify-document`
(mechanic). Where a test needs a profile "complete" for `ensureVerificationRecord`
to pass (e.g. `userOtpLogin.integration.test.ts`'s login-state test), it
seeds `profileImage` directly via the repository instead of exercising the
upload endpoint.

Current coverage: user OTP register/login (Telegram + SMS), session
lifecycle (refresh/logout/logout-all), profile/info, vehicles, the SMS
webhook, and the mechanic-side profile/info/skill-service and
publishable-API-key-gated verify-token routes. Not yet covered: the
Authentik browser-redirect flow (`/auth/start`, `/auth/callback`,
back-channel logout) and the mirrored mechanic OTP/login flow — same
mocking technique would apply, just not yet written.

## CI

`.github/workflows/pr-check.yml`'s `integration-test` job starts Postgres
and Redis as GitHub Actions `services:` and runs `npm run test:integration`
against them.
