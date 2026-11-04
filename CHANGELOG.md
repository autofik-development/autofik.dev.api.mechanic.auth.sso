Version: 1.0.3
Date: 29-08-2026
Feature:
  - require service-code header on requests, validated against allowed service codes from gateway
  - implement mechanic online/offline status
    - add update-status endpoint for mechanics to toggle online/offline
  - implement state on mechanic auth flow, remove required x-public-key, merge telegram/sms resend otp into one endpoint
  - implement state tracking in every endpoint request
  - add logging on verify otp flow
  - implement Jaeger tracing config for observability

Fixed:
  - fix pipeline pr-check workflow
  - fix service logging implementation
  - fix update endpiont /resend by khmer otp massage

Version: 1.0.2
Date: 21-08-2026

Fixed:
  - fix condition check otp provider using by phone number
  - notify user if don't have telegram route to using sms
  - modify resend otp by request 2 controller check by phone request
Date: 12-08-2026
Feature:
  - implement mechanic login otp telegram and sms
  - implement mechanic refresh token and logout
  - implement mechanic setup profile with image upload support
  - implement skill service management for mechanics
  - implement verify document upload for KYC (selfie, work-video, national-id)
  - update mechanic verify document endpoint to accept multiple files in a single request
    - support selfie, work-video, and national-id in one multipart upload
  - remove address field from mechanic profile entity and update API
  - implement sso new provider for mechanic freeland
  - implement get mechanic verify token

Fixed:
  - fix swagger OpenAPI schema indentation for multipart profile update body
  - remove address from mechanic profile response and update payload

Version: 1.0.1
Date: 09-08-2026
Feature:
  - implement SMS gateway for otp verification
  - check validation for phone number and send otp base on proivder
    - if phone number dont't have telegram send otp via SMS gateway
    - if phone number have telegram send otp via telegram gateway

Fixed:
  - fix update change enum for vehicle profile
  - update ci remove e2e test
  - update check condition for run evironment mode
    - check if node env is production and master dont't be expose api document
  - update node env for loading secret path for production key with kubernetes secret

Version: 1.0.0
Date: 05-08-2026
Feature:
  - setup config authentik implement openid
  - implement lifecycle token managment as access and refresh
  - request otp via telegram getway
  - implement call back url from authentik check idtoken
  - implement otp verification via otp telegram getway
  - implement setup vechile profile verify profile
  - implement refresh token for renew access token

