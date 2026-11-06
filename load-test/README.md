# Mechanic SSO load tests

k6 tests for the mechanic OTP/OAuth journey: login, profile/info, skill
service, location, session refresh, and logout.

## Prerequisites

- Install [k6](https://k6.io/docs/get-started/installation/), or use the Docker
  compose commands below.
- Run the API with `TELEGRAM_GATEWAY_TEST=true` so OTP verification uses the
  fixed test code.
- Use a disposable PostgreSQL/Redis/Authentik environment. The test setup
  provisions real mechanic identities and sessions.

## Running

```bash
npm run loadtest:smoke
npm run loadtest:load
npm run loadtest:stress
npm run loadtest:spike
npm run loadtest:soak

npm run loadtest:docker:smoke
```

Run an individual journey with:

```bash
k6 run -e PROFILE=load load-test/tests/mechanic-auth-journey.js
```

The main entry point is `load-test/tests/full-performance.js`; it now runs the
mechanic journey only. `POOL_SIZE` defaults to 20 and `THINK_TIME` defaults to
1 second. `BASE_URL`, `PROFILE`, `VUS`, `TARGET`, `DURATION`, `SKIP_REFRESH`,
and `SKIP_LOGOUT` can be supplied as k6 environment variables.

## Layout

```text
load-test/
  config/profiles.js
  flows/mechanicFlow.js
  lib/http.js
  lib/identity.js
  lib/metrics.js
  tests/health.js
  tests/mechanic-auth-journey.js
  tests/full-performance.js
```
