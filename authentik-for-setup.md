# Authentik Setup Guide

This document describes how to configure Authentik for the Autofik SSO service.

## Prerequisites

- Authentik instance running (e.g. `https://authentik.master.autofik.com`)
- Authentik admin access (`/if/admin/`)
- API token with admin privileges (`AUTHENTIK_API_TOKEN`)

## Environment Variables

```env
AUTHENTIK_URL=https://authentik.master.autofik.com
AUTHENTIK_APP_SLUG=authentik-user
AUTHENTIK_CLIENT_ID=<client-id>
AUTHENTIK_CLIENT_SECRET=<client-secret>
AUTHENTIK_REDIRECT_URI=http://localhost:4000/api/user/auth/callback
AUTHENTIK_API_TOKEN=<api-token>
AUTHENTIK_SCOPE=openid profile offline_access
```

- `AUTHENTIK_APP_SLUG` must match the **slug** of the OAuth2/OIDC application exactly (case-sensitive).
- `AUTHENTIK_REDIRECT_URI` must be listed in the application's Redirect URIs.

## 1. Create OAuth2/OIDC Application

1. Open **Applications → OAuth2/OIDC → Create**.
2. Set the following fields:
   - **Name**: `authentik-user` (or your preferred display name)
   - **Slug**: `authentik-user` (lowercase, no spaces — this must match `AUTHENTIK_APP_SLUG`)
   - **Client ID**: copy the auto-generated value into `.env` as `AUTHENTIK_CLIENT_ID`
   - **Client Secret**: generate one and copy into `.env` as `AUTHENTIK_CLIENT_SECRET`
   - **Redirect URIs**: add `http://localhost:4000/api/user/auth/callback`
   - **Logout URI**: add `https://<your-api-host>/api/user/auth/logout` (back-channel logout endpoint)
   - **Grant types**: enable at minimum
     - `Authorization code`
     - `Refresh token`
     - `Password` (if using direct password grant)
   - **Authorization flow**: select a flow that can complete without interactive prompts for server-side recovery, or a standard login flow for browser SSO.
3. Save the application.

## 2. Create the Recovery Flow

The backend uses Authentik's recovery link mechanism to obtain an authorization code without interactive user input. This requires a flow with identification and password stages.

### 2.1 Create the Flow

1. Go to **Flows → Create**.
2. Set:
   - **Name**: `default-recovery-flow`
   - **Slug**: `default-recovery-flow`
   - **Designation**: `Recovery`
3. Save.

### 2.2 Add to System Brand

Open **Syetem -> Brand** tab. Click Edit and find Default flows -> Recovery-flow and add default-recovery-flow

## 3. Create the Authentication Flow

1. Go to **Flows → Create**.
2. Set:
   - **Name**: `ropc-password-login`
   - **Slug**: `ropc-password-login`
   - **Designation**: `Authentication`
3. Save.

### 3.1 Stage Bindings

A minimal Authentication flow:

| Order | Name | Type |
|-------|------|------|
| 10 | `ropc-identification` | Identification Stage |
| 20 | `default-authentication-password` | Password Stage |
| 30 | `default-authentication-login` |	User Login Stage |

## 4. Configure the OAuth2 Application Flows

1. Open the OAuth2/OIDC application created in Step 1.
2. Under **Flow** settings:
   - **Authorization Flow**: select the flow created in Section 3 (`default-provider-authorization-implicit-consent`).
   - **Authentication Flow**: select the flow created in Section 3 (`ropc-password-login`).
   - **Invalidation Flow**: select a flow that can end a session (e.g. `default-provider-invalidation-flow`).
   - **Logout Flow**: select a flow for interactive logout if needed.
3. Save.

## 5. Set the Application's Redirect URIs (again)

Double-check that the application has exactly these Redirect URIs:

```
http://localhost:4000/api/user/auth/callback
```

Add any production URLs here as well, for example:

```
https://api.autofik.com/api/user/auth/callback
```

## 6. Set the Logout URI

In the same OAuth2/OIDC application settings, set the **Logout URI** to your API's back-channel logout endpoint:

```
https://<your-api-host>/api/user/auth/logout
```

This is the endpoint Authentik calls when a user session is terminated. The backend verifies the `logout_token` signature and revokes the matching local session.

## 7. Create an API Token

1. Go to **Tokens → Create**.
2. Set:
   - **Identifier**: `autofik-api-token`
   - **Expiring**: `Never`
3. Save the token value into `.env` as `AUTHENTIK_API_TOKEN`.

This token is used by the backend to call Authentik's admin API (create users, create recovery links, list/delete sessions, etc.).
