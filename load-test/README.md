# Load / performance testing (k6)

Performance tests for the SSO API's real request chains: OTP login →
profile/info → resource CRUD → session refresh → logout, for both `/api/user`
and `/api/mechanic`.

## Install k6

k6 is a Go binary, not an npm package — install it once per machine:

```bash
# macOS
brew install k6

# Debian/Ubuntu
sudo gpg -k
sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69
echo "deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main" | sudo tee /etc/apt/sources.list.d/k6.list
sudo apt-get update && sudo apt-get install k6

# or, no local install, via Docker:
docker run --rm -i --network host -v "$PWD:/work" -w /work grafana/k6 run -e BASE_URL=http://localhost:4000 load-test/tests/full-performance.js
```

### Running via Docker Compose (no local k6 binary needed)

`docker/docker-compose.loadtest.yaml` wraps the same `grafana/k6` image behind
`docker compose run`, using `network_mode: host` so the container reaches
`localhost:4000` exactly like the app expects (Linux only — on macOS/Windows
Docker Desktop, put the `k6` service on the same network as `api-sso` in
`docker-compose.yml` instead and point `BASE_URL` at that service name).

```bash
npm run loadtest:docker:health
npm run loadtest:docker:smoke
npm run loadtest:docker:load
npm run loadtest:docker:stress
npm run loadtest:docker:spike
npm run loadtest:docker:soak

# ad-hoc: any k6 args, e.g. one domain only or a custom BASE_URL/PROFILE
docker compose -f docker/docker-compose.loadtest.yaml run --rm k6 \
  run -e PROFILE=load -e BASE_URL=http://localhost:4000 load-test/tests/user-auth-journey.js
```

## Prerequisites — read before running anything

1. **The target server must run with `TELEGRAM_GATEWAY_TEST=true`.** This
   makes `POST /otp/request` skip the real Telegram Gateway call and always
   accept the fixed code `12345` on verify (see
   [`src/services/userOtpService.ts`](../src/services/userOtpService.ts) /
   `mechanicOtpService.ts`). Without it, every login attempt sends a real
   Telegram message and the test can't know the code to verify with.
2. **Authentik must be reachable and configured**, same as for normal local
   dev (`AUTHENTIK_URL`, client id/secret, etc. in `.env`). The test-mode
   bypass above only skips the *Telegram* leg — every OTP verify still
   provisions/looks up the user in Authentik and mints a real OAuth token
   pair, and `/token/refresh` and `/logout` also call Authentik directly.
   There is no way to load-test this API's auth flow without a live
   Authentik instance behind it.
3. **Point it at a disposable environment, not shared staging/prod.** Each
   run provisions real user/mechanic accounts in Authentik and Postgres (see
   "Account pool" below) and creates/deletes vehicle rows. Use a throwaway
   Postgres/Redis/Authentik stack (e.g. `docker/docker-compose.test.yaml`
   plus a local Authentik) if at all possible.

Run the app itself normally (`npm run dev` / `npm start`, or the Dockerfile),
just with `TELEGRAM_GATEWAY_TEST=true` set.

## Account pool — why logins don't create a new user every iteration

Every OTP verify that resolves to a phone number Authentik hasn't seen
before provisions a brand-new Authentik identity
(`AuthentikServiceUtiles.provisionUser`). Running one-user-per-iteration
under `stress`/`soak` load would flood Authentik with tens of thousands of
throwaway accounts per run.

Instead, each test's `setup()` provisions a fixed-size pool of accounts
once (`POOL_SIZE`, default 20) before the timed run starts, and every
iteration picks a random phone from that pool. Repeated logins for the same
phone go through the normal *returning user* path — still a real OTP
request/verify/Authentik-token-mint round trip, just without minting a new
identity every time. User-pool phones use prefix `+8559…`, mechanic-pool
phones `+8558…`, so the two never collide.

## Layout

```
load-test/
  config/profiles.js     # smoke/load/stress/spike/soak k6 executor + threshold presets
  lib/http.js             # BASE_URL + header helpers
  lib/identity.js         # phone/device id generators
  lib/metrics.js          # custom Trend/Rate metrics per journey step
  flows/userFlow.js       # the /api/user journey, reusable across test files
  flows/mechanicFlow.js   # the /api/mechanic journey
  tests/health.js             # /health only — no auth, safe anywhere
  tests/user-auth-journey.js  # /api/user journey only
  tests/mechanic-auth-journey.js # /api/mechanic journey only
  tests/full-performance.js   # both journeys together, 70/30 split — the main entry point
```

## Running

```bash
# 1. Sanity-check the flow itself, 1 VU / a few iterations
npm run loadtest:smoke

# 2. Expected steady-state traffic
npm run loadtest:load

# 3. Push past capacity to find the breaking point
npm run loadtest:stress

# 4. Sudden burst then recovery
npm run loadtest:spike

# 5. Sustained moderate load for a long time (leak/degradation detection)
npm run loadtest:soak

# Just the health endpoint
npm run loadtest:health

# Only one domain
k6 run -e PROFILE=load load-test/tests/user-auth-journey.js
k6 run -e PROFILE=load load-test/tests/mechanic-auth-journey.js
```

Always run `smoke` first against a new environment — it fails fast on
config problems (wrong `BASE_URL`, `TELEGRAM_GATEWAY_TEST` not set, Authentik
unreachable) before you burn time on a bigger profile.

### Useful env vars

| Var | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:4000` | API base URL |
| `PROFILE` | `smoke` | `smoke` \| `load` \| `stress` \| `spike` \| `soak` |
| `POOL_SIZE` | `20` | accounts provisioned per domain in `setup()` |
| `USER_SHARE` | `0.7` | fraction of load routed to the user journey in `full-performance.js` (rest goes to mechanic) |
| `THINK_TIME` | `1` | seconds slept between iterations, per VU |
| `VUS` / `TARGET` / `DURATION` | profile-specific | override a profile's VU count / peak target / duration without editing `profiles.js` |
| `SKIP_REFRESH` | `false` | set `true` to skip the `/token/refresh` step |
| `SKIP_LOGOUT` | `false` | set `true` to skip the `/logout` step |

Example — a bigger load run against staging-like infra:

```bash
k6 run -e PROFILE=load -e BASE_URL=http://localhost:4000 -e TARGET=100 -e DURATION=10m \
  load-test/tests/full-performance.js
```

## Reading results

k6 prints a summary per run: request counts, `http_req_duration` percentiles,
`http_req_failed` rate, and the custom per-step Trends (`otp_request_duration`,
`otp_verify_duration`, `profile_duration`, `vehicle_duration`,
`refresh_duration`, `logout_duration`) plus `journey_errors` (rate of failed
checks). A run exits non-zero if any threshold in `config/profiles.js` is
breached — wire that into CI the same way `npm run test:integration` already
gates merges, if desired.

To export raw results (e.g. for a dashboard), add `--out json=results.json`
or `--out csv=results.csv` to any `k6 run` invocation.

## Running in CI

`.github/workflows/load-test.yml` runs automatically on every push to
`134-task-implement-load-test-and-full-operation-test-flow` (`profile=load`,
`target=full-performance`), and can also be triggered manually
(`workflow_dispatch`) from the Actions tab with a different `profile`/
`target`. Either way it hits an existing disposable environment, not a
container CI stands up itself — a real run needs a live Authentik behind
the target (see Prerequisites above), which CI can't provision, so the env
`LOADTEST_BASE_URL` points to must already be running before any push
lands.

Set repo secret `LOADTEST_BASE_URL` to that environment's URL (it must
already be running with `TELEGRAM_GATEWAY_TEST=true` and a working
Authentik, same as any manual run). Results are uploaded as the
`load-test-results` artifact (k6's `--summary-export` JSON) and a summary
(requests, failure rate, checks passed, avg/p95 duration) is posted to
Telegram via `scripts/notify-loadtest-report.sh`, reusing the
`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`/`TELEGRAM_MESSAGE_THREAD_ID` secrets
already used by the other workflows. The job fails if k6's thresholds are
breached, same as a local run.

## Known side effects of running these tests

- Leaves `POOL_SIZE` real users/mechanics behind in Authentik and Postgres
  (deliberately — see "Account pool" above).
- Each `full-performance`/`user-auth-journey` iteration creates and deletes
  one vehicle row for its chosen pooled user — net zero rows, but visible in
  DB activity while running.
- Each iteration creates a new `devices` row (one per phone+device
  combination) since every iteration generates a fresh `deviceId` — these
  accumulate per pooled account across a run and are not cleaned up
  afterward.
