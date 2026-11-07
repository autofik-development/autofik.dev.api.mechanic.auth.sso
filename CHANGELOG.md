Version: 1.0.0
Date: 2024-06-10
Feature:
  - require service-code header on requests, validated against allowed service codes from gateway
  - implement mechanic online/offline status
    - add update-status endpoint for mechanics to toggle online/offline
  - implement state on mechanic auth flow, remove required x-public-key, merge telegram/sms resend otp into one endpoint
  - implement state tracking in every endpoint request
  - add logging on verify otp flow
  - implement Jaeger tracing config for observability
