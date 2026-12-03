# Authentik setup for mechanic SSO

This service has one Authentik application: the mechanic application. It does
not expose or require a user application.

## Environment

```env
AUTHENTIK_URL=https://authentik.example.com
AUTHENTIK_MECHANIC_FREELAND_APP_SLUG=authentik-mechanic-freeland
AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID=<client-id>
AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET=<client-secret>
AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI=http://localhost:4000/api/mechanic/auth/callback
AUTHENTIK_API_TOKEN=<api-token>
AUTHENTIK_SCOPE=openid profile offline_access
```

The redirect URI must be registered on the mechanic OAuth2/OIDC application.
Register the production callback URL in the same application when deploying.

## OAuth2/OIDC application

Create an OAuth2/OIDC application in Authentik with:

- a slug matching `AUTHENTIK_MECHANIC_FREELAND_APP_SLUG`;
- the mechanic callback URL as a redirect URI;
- Authorization Code and Refresh Token grants enabled;
- a recovery/authentication flow that can complete the server-side recovery
login without interactive prompts;
- the API callback URL configured as the application's back-channel logout URI:
  `https://<api-host>/api/mechanic/auth/logout`.

The API uses the recovery flow to obtain an authorization code for OTP-based
mechanic login. A practical flow includes identification, password, and identity
login stages. Configure the recovery flow as the system brand's default
recovery flow if required by your Authentik version.

## API token

Create a non-expiring Authentik API token with permission to provision
mechanic identities, create recovery links, inspect/delete sessions, and manage
OAuth token rows. Set it as `AUTHENTIK_API_TOKEN`.

Authentik lists another user's OAuth tokens only to a superuser. With any other
account, account deletion and `/logout/all` find no tokens and report success.
Account deletion never deletes the Authentik user: the same phone number may
belong to another application.

## SMS webhook

Configure Authentik's generic SMS stage to call:

```text
https://<api-host>/webhook/authentik/sms
```

Use Bearer authentication with the same value as
`AUTHENTIK_SMS_WEBHOOK_TOKEN`. The service forwards the message to Plasgate.
