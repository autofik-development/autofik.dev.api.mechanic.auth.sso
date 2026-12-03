Version: 1.0.0-rc
Date: 2026-11-23
  - add POST /api/mechanic/account/delete: accounts at least 30 days old can be permanently deleted
    - records the deletion in the new `deleted_mechanic` table (create it manually in production)
    - removes the mechanic from the database, then their images and KYC files from MinIO
    - deletes only the mechanic app's tokens and sessions in Authentik; the Authentik user is kept
    - add optional ACCOUNT_DELETE_MIN_AGE_MINUTES to shorten the 30 days for testing
  - add mechanic state `in_review` on verify otp when KYC documents are uploaded and pending review
  - add mechanic state `verify_doc` on verify otp when skill service is complete but documents are not yet verified
    - `resume_onboarding` is now returned only when skill service is not complete
  - add `state` (`in_review` / `login`) to GET /api/mechanic/info based on KYC status
  - add `role` to verify billing verify token response
  - add release workflow to build and push the Docker image when a GitHub Release is published
  - rename GET /api/mechanic/profile to GET /api/mechanic/verify-profile
  - remove GitHub Actions run link from Telegram test and load test report messages
  - remove load test workflow
  - bump dotenv 17.4.2 -> 18.0.9
  - bump tough-cookie 4.1.4 -> 6.1.0
  - fix integration tests for renamed profile route

Version: 1.0.2
Date: 2026-11-07
  - upgrade OpenTelemetry packages to 3.x and move tracing from sdk-trace-base to sdk-trace
  - bump @vitest/coverage-v8 to 5.0.5
  - override typeorm's ioredis to use the project ioredis version

Version: 1.0.0
Date: 2024-06-10
  - require service-code header on requests, validated against allowed service codes from gateway
  - implement mechanic online/offline status
    - add update-status endpoint for mechanics to toggle online/offline
  - implement state on mechanic auth flow, remove required x-public-key, merge telegram/sms resend otp into one endpoint
  - implement state tracking in every endpoint request
  - add logging on verify otp flow
  - implement Jaeger tracing config for observability
