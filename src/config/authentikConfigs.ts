import crypto from 'crypto';
import axios, { AxiosInstance } from 'axios';
import qs from 'qs';
import { Span, SpanStatusCode, trace } from '@opentelemetry/api';
// Every request to Authentik goes through these pooled connections, which the
// heartbeat keeps open, so calls reuse a warm connection instead of
// re-handshaking.
import { authentikHttpAgent, authentikHttpsAgent } from './authentikConnection';

const authentikTracer = trace.getTracer('autofik-sso-external-calls');

interface AuthentikError {
  response?: {
    status: number;
    data: any;
  };
  message?: string;
}

function parseAuthentikError(error: AuthentikError): string {
  if (!error) return 'Unknown Authentik error';

  const data = error.response?.data;

  if (data) {
    if (data.detail) return data.detail;
    if (data.error_description) return data.error_description;
    if (data.error) return data.error;

    if (typeof data === 'object') {
      return Object.entries(data)
        .map(([k, v]) => (Array.isArray(v) ? `${k}: ${v.join(', ')}` : `${k}: ${v}`))
        .join(' | ');
    }
  }

  return error.message || 'Unknown Authentik error';
}

// Low-cardinality form of an Authentik request path for span names and
// attributes: origin, query and fragment dropped, and the object-lookup
// segment of a DRF API route (/api/v3/<app>/<model>/<lookup>/...) replaced
// with {id}. Raw paths carry user pks, session uuids and app-password
// identifiers (tg-<pk>-<deviceId>), and lookups put the phone-derived
// username in the query string. Other paths (/application/o/token/ etc.)
// are fixed and pass through minus the query.
export function authentikEndpointTemplate(url = ''): string {
  const segments = url
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')
    .split(/[?#]/)[0]
    .split('/');
  if (segments[1] === 'api' && segments[2] === 'v3' && segments[5]) {
    segments[5] = '{id}';
  }
  return segments.join('/');
}

export interface AuthentikConfig {
  baseUrl: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  apiToken?: string;
}

// Scope for tokens handed to API clients. Strips `profile` from the
// configured scope: profile claims embed the user's phone number in the JWT
// payload (readable by anyone holding the token, even after revocation), and
// the API authenticates via the session binding, which needs no identity
// claims. The browser SSO flow (buildAuthUrl/exchangeCode) keeps the full
// configured scope — it reads preferred_username from userinfo.
function clientTokenScope({ offline = true }: { offline?: boolean } = {}): string {
  const configured = (process.env.AUTHENTIK_SCOPE || 'openid profile offline_access').split(/\s+/);
  const scopes = configured.filter((s) => s && s !== 'profile');
  if (!scopes.includes('openid')) scopes.push('openid');
  if (offline && !scopes.includes('offline_access')) scopes.push('offline_access');
  return scopes.join(' ');
}

export class AuthentikClient {
  private client: AxiosInstance;

  constructor(private config: AuthentikConfig) {
    this.client = axios.create({
      baseURL: config.baseUrl.replace(/\/$/, ''),
      timeout: 120000,
      httpAgent: authentikHttpAgent,
      httpsAgent: authentikHttpsAgent,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.client.interceptors.request.use((config) => {
      const endpoint = authentikEndpointTemplate(config.url);
      const span = authentikTracer.startSpan(
        `authentik.${(config.method || 'request').toUpperCase()} ${endpoint}`,
        { attributes: { 'peer.service': 'authentik', 'authentik.endpoint': endpoint } },
      );
      (config as { otelSpan?: Span }).otelSpan = span;
      return config;
    });

    this.client.interceptors.response.use(
      (res) => {
        const span = (res.config as { otelSpan?: Span } | undefined)?.otelSpan;
        if (span) {
          span.setStatus({ code: SpanStatusCode.OK });
          span.end();
        }
        return res;
      },
      (err) => {
        const message = parseAuthentikError(err);
        const span = (err.config as { otelSpan?: Span } | undefined)?.otelSpan;
        if (span) {
          span.recordException(err);
          span.setAttribute('error.message', message);
          span.setStatus({ code: SpanStatusCode.ERROR, message });
          span.end();
        }
        if (err.response?.status !== 404) {
          console.error('Authentik API Error:', message);
        }
        return Promise.reject(err);
      },
    );
  }

  private get clientId(): string {
    return this.config.clientId || '';
  }

  private get clientSecret(): string {
    return this.config.clientSecret || '';
  }

  private get redirectUri(): string {
    return this.config.redirectUri || '';
  }

  private getAuthHeader() {
    if (!this.config.apiToken) {
      throw new Error('Missing AUTHENTIK_API_TOKEN');
    }

    return {
      Authorization: `Bearer ${this.config.apiToken}`,
    };
  }
  async registerUserByEmailProvider(
    username: string,
    email: string,
    password: string,
    firstName?: string,
    lastName?: string,
  ) {
    const logTag = `[AuthentikClient.registerUserByEmailProvider username=${username}]`;
    console.log(`${logTag} start`);
    try {
      const name = `${firstName || ''} ${lastName || ''}`.trim();

      let user;

      try {
        // Try create
        const userRes = await this.client.post(
          '/api/v3/core/users/',
          {
            username,
            email,
            name,
            is_active: true,
            type: 'external',
          },
          { headers: this.getAuthHeader() },
        );

        user = userRes.data;

        // Set password ONLY for new user
        await this.client.post(
          `/api/v3/core/users/${user.pk}/set_password/`,
          { password },
          { headers: this.getAuthHeader() },
        );

        console.log(`${logTag} created new Authentik user pk=${user.pk}`);
        return { success: true, user, isNew: true };
      } catch (error: any) {
        const parsed = parseAuthentikError(error);

        // ✅ HANDLE EXISTING USER
        if (parsed.includes('must be unique')) {
          // 🔥 Fetch existing user instead of using null
          const existing = await this.client.get(`/api/v3/core/users/?username=${username}`, {
            headers: this.getAuthHeader(),
          });

          user = existing.data.results?.[0];

          if (!user) {
            console.error(`${logTag} user exists but could not be fetched`);
            return {
              success: false,
              error: 'User exists but cannot fetch user data',
            };
          }

          console.log(`${logTag} resolved to existing Authentik user pk=${user.pk}`);
          return {
            success: true,
            user,
            isNew: false,
          };
        }

        throw error;
      }
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // login user by phone provider sms getway
  async loginUserByPhone(
    username: string,
    email: string,
    password: string,
    firstName?: string,
    lastName?: string,
  ) {
    const logTag = `[AuthentikClient.loginUserByPhone username=${username}]`;
    console.log(`${logTag} start`);
    try {
      // Authentik rejects blank username/name on user creation.
      if (!username) {
        console.error(`${logTag} rejected: username is required`);
        return { success: false, error: 'username is required to provision an Authentik user' };
      }
      const name = `${firstName || ''} ${lastName || ''}`.trim() || username;

      let user;

      try {
        // Try create
        const userRes = await this.client.post(
          '/api/v3/core/users/',
          {
            username,
            email,
            name,
            is_active: true,
            type: 'external',
          },
          { headers: this.getAuthHeader() },
        );

        user = userRes.data;

        // Set password ONLY for new user
        await this.client.post(
          `/api/v3/core/users/${user.pk}/set_password/`,
          { password },
          { headers: this.getAuthHeader() },
        );

        console.log(`${logTag} created new Authentik user pk=${user.pk}`);
        return { success: true, user, isNew: true };
      } catch (error: any) {
        const parsed = parseAuthentikError(error);

        // ✅ HANDLE EXISTING USER
        if (parsed.includes('must be unique')) {
          // 🔥 Fetch existing user instead of using null
          const existing = await this.client.get(`/api/v3/core/users/?username=${username}`, {
            headers: this.getAuthHeader(),
          });

          user = existing.data.results?.[0];

          if (!user) {
            console.error(`${logTag} user exists but could not be fetched`);
            return {
              success: false,
              error: 'User exists but cannot fetch user data',
            };
          }

          console.log(`${logTag} resolved to existing Authentik user pk=${user.pk}`);
          return {
            success: true,
            user,
            isNew: false,
          };
        }

        throw error;
      }
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // ✅ FIXED OAuth (URL-encoded)
  async getToken(username: string, password: string) {
    const logTag = `[AuthentikClient.getToken username=${username}]`;
    console.log(`${logTag} start`);
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password,
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization:
              'Basic ' + Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64'),
          },
        },
      );

      console.log(`${logTag} succeeded`);
      return {
        success: true,
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async refreshToken(refreshToken: string) {
    const logTag = '[AuthentikClient.refreshToken]';
    console.log(`${logTag} start`);
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization:
              'Basic ' + Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64'),
          },
        },
      );

      console.log(`${logTag} succeeded`);
      return {
        success: true,
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async mintToken(
    username: string,
    appPasswordKey: string,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    const logTag = `[AuthentikClient.mintToken username=${username}]`;
    console.log(`${logTag} start`);
    try {
      const scope = clientTokenScope({ offline: false });
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password: appPasswordKey,
          client_id: this.clientId,
          client_secret: this.clientSecret,
          scope,
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        },
      );

      console.log(`${logTag} succeeded`);
      return {
        accessToken: response.data.access_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      throw new Error(`Failed to mint token: ${parseAuthentikError(error)}`);
    }
  }

  async getUserInfo(accessToken: string) {
    const logTag = '[AuthentikClient.getUserInfo]';
    console.log(`${logTag} start`);
    try {
      const res = await this.client.get('/application/o/userinfo/', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      console.log(`${logTag} succeeded preferred_username=${res.data?.preferred_username}`);
      return { success: true, user: res.data };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async revokeToken(token: string, tokenTypeHint?: 'access_token' | 'refresh_token') {
    const logTag = `[AuthentikClient.revokeToken tokenTypeHint=${tokenTypeHint ?? '(none)'}]`;
    console.log(`${logTag} start`);
    try {
      await this.client.post(
        '/application/o/revoke/',
        qs.stringify({
          token,
          client_id: this.clientId,
          client_secret: this.clientSecret,
          ...(tokenTypeHint ? { token_type_hint: tokenTypeHint } : {}),
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        },
      );

      console.log(`${logTag} succeeded`);
      return { success: true };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // The authenticated_sessions list endpoint does NOT support filtering by
  // user pk — an unknown `?user=` param is silently ignored and the API
  // returns every user's sessions. Filter server-side by `user__username`
  // (the only user filter this endpoint supports) and additionally verify
  // each session's owner pk before deleting, so a filter regression can
  // never wipe other users' sessions.
  async deleteUserSessions(username: string, expectedUserPk: string) {
    const logTag = `[AuthentikClient.deleteUserSessions username=${username} userPk=${expectedUserPk}]`;
    console.log(`${logTag} start`);
    if (!username || !expectedUserPk) {
      console.error(`${logTag} rejected: username and user pk are required`);
      return {
        success: false,
        error: 'username and user pk are required to delete sessions',
      };
    }
    try {
      let deleted = 0;
      let total = 0;

      // The list endpoint is paginated; re-fetch page 1 until it comes back
      // empty (deleting shifts remaining items forward). Bail if a whole page
      // fails to delete so a persistent error can't loop forever.
      for (;;) {
        const res = await this.client.get(
          `/api/v3/core/authenticated_sessions/?user__username=${encodeURIComponent(username)}`,
          { headers: this.getAuthHeader() },
        );

        const sessions: Array<{ uuid: string; user: number | string }> = res.data?.results ?? [];
        const owned = sessions.filter((s) => String(s.user) === String(expectedUserPk));
        if (owned.length === 0) break;
        total += owned.length;

        let deletedThisPage = 0;
        for (const session of owned) {
          try {
            await this.client.delete(`/api/v3/core/authenticated_sessions/${session.uuid}/`, {
              headers: this.getAuthHeader(),
            });
            deleted += 1;
            deletedThisPage += 1;
          } catch (error: any) {
            console.warn(
              `[AuthentikClient] failed to delete session ${session.uuid}:`,
              parseAuthentikError(error),
            );
          }
        }
        if (deletedThisPage === 0) break;
      }

      console.log(`${logTag} succeeded deleted=${deleted}/${total}`);
      return { success: true, deleted, total };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  // The token's `sid` claim cannot be matched to a session via the API (it
  // hashes the internal cookie key, which is never exposed). Instead we
  // identify "our" session right after the login flow creates it: logins per
  // user are serialized by a Redis lock, so the newest owned session is the
  // one this flow just made.
  async findNewestSessionUuid(username: string, expectedUserPk: string) {
    const logTag = `[AuthentikClient.findNewestSessionUuid username=${username} userPk=${expectedUserPk}]`;
    console.log(`${logTag} start`);
    if (!username || !expectedUserPk) {
      console.error(`${logTag} rejected: username and user pk are required`);
      return {
        success: false as const,
        error: 'username and user pk are required to find a session',
      };
    }
    try {
      const res = await this.client.get(
        `/api/v3/core/authenticated_sessions/?user__username=${encodeURIComponent(username)}`,
        { headers: this.getAuthHeader() },
      );

      const sessions: Array<{ uuid: string; user: number | string; last_used?: string }> =
        res.data?.results ?? [];
      const owned = sessions.filter((s) => String(s.user) === String(expectedUserPk));
      if (owned.length === 0) {
        console.log(`${logTag} succeeded, no owned session found`);
        return { success: true as const, uuid: undefined };
      }
      const newest = owned.reduce((a, b) =>
        new Date(a.last_used ?? 0) >= new Date(b.last_used ?? 0) ? a : b,
      );
      console.log(`${logTag} succeeded uuid=${newest.uuid}`);
      return { success: true as const, uuid: newest.uuid };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false as const,
        error: parseAuthentikError(error),
      };
    }
  }

  async deleteSessionByUuid(sessionUuid: string) {
    const logTag = `[AuthentikClient.deleteSessionByUuid sessionUuid=${sessionUuid}]`;
    console.log(`${logTag} start`);
    try {
      await this.client.delete(`/api/v3/core/authenticated_sessions/${sessionUuid}/`, {
        headers: this.getAuthHeader(),
      });
      console.log(`${logTag} succeeded`);
      return { success: true as const };
    } catch (error: any) {
      // Already gone counts as done — sessions self-expire within ~a day.
      if (error?.response?.status === 404) {
        console.log(`${logTag} already gone (404), treating as success`);
        return { success: true as const };
      }
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false as const,
        error: parseAuthentikError(error),
      };
    }
  }

  // Deletes OAuth2 tokens by user via the admin API instead of the OAuth revoke
  // endpoint — revoke silently returns 200 for token strings it doesn't
  // recognize, so stale stored tokens would otherwise survive.
  async deleteUserOauthTokens(userPk: string) {
    const logTag = `[AuthentikClient.deleteUserOauthTokens userPk=${userPk}]`;
    console.log(`${logTag} start`);
    const endpoints = ['/api/v3/oauth2/refresh_tokens/', '/api/v3/oauth2/access_tokens/'];
    try {
      let deleted = 0;
      let total = 0;

      for (const base of endpoints) {
        // Same pagination handling as deleteUserSessions.
        for (;;) {
          const res = await this.client.get(`${base}?user=${encodeURIComponent(userPk)}`, {
            headers: this.getAuthHeader(),
          });

          const tokens: Array<{ pk: number }> = res.data?.results ?? [];
          if (tokens.length === 0) break;
          total += tokens.length;

          let deletedThisPage = 0;
          for (const t of tokens) {
            try {
              await this.client.delete(`${base}${t.pk}/`, { headers: this.getAuthHeader() });
              deleted += 1;
              deletedThisPage += 1;
            } catch (error: any) {
              console.warn(
                `[AuthentikClient] failed to delete oauth token ${t.pk}:`,
                parseAuthentikError(error),
              );
            }
          }
          if (deletedThisPage === 0) break;
        }
      }

      console.log(`${logTag} succeeded deleted=${deleted}/${total}`);
      return { success: true, deleted, total };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  // Highest access-token pk currently held by a user. AccessToken.pk is an
  // auto-increment integer, so the maximum is the most recently minted token —
  // which, called right after a mint, is the token we just obtained. This is
  // how a refresh learns the identity of its own new token without ever seeing
  // a pk in the token response.
  //
  // `ordering` is only a hint; the max is computed locally so an Authentik
  // version that ignores the param still returns the right answer. page_size is
  // generous because a single user's live tokens are few.
  async getLatestAccessTokenPk(userPk: string) {
    const logTag = `[AuthentikClient.getLatestAccessTokenPk userPk=${userPk}]`;
    console.log(`${logTag} start`);
    try {
      const res = await this.client.get(
        `/api/v3/oauth2/access_tokens/?user=${encodeURIComponent(userPk)}&ordering=-pk&page_size=100`,
        { headers: this.getAuthHeader() },
      );
      const tokens: Array<{ pk: number }> = res.data?.results ?? [];
      if (tokens.length === 0) {
        console.log(`${logTag} succeeded, no tokens found`);
        return { success: true, pk: null as number | null };
      }

      const pk = tokens.reduce((max, t) => (t.pk > max ? t.pk : max), tokens[0].pk);
      console.log(`${logTag} succeeded pk=${pk}`);
      return { success: true, pk: pk as number | null };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return { success: false, pk: null as number | null, error: parseAuthentikError(error) };
    }
  }

  // Removes one access token row by primary key. Unlike /application/o/revoke/
  // — which returns 200 even for tokens it does not recognise — this actually
  // deletes the row and reports real failures.
  async deleteAccessTokenByPk(pk: number) {
    const logTag = `[AuthentikClient.deleteAccessTokenByPk pk=${pk}]`;
    console.log(`${logTag} start`);
    try {
      await this.client.delete(`/api/v3/oauth2/access_tokens/${pk}/`, {
        headers: this.getAuthHeader(),
      });
      console.log(`${logTag} succeeded`);
      return { success: true };
    } catch (error: any) {
      // Already gone (expired and reaped, or removed by a parallel flow) is a
      // success for our purposes: the row is not there any more.
      if (error?.response?.status === 404) {
        console.log(`${logTag} already gone (404), treating as success`);
        return { success: true };
      }
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return { success: false, error: parseAuthentikError(error) };
    }
  }

  async setUserPassword(userPk: string, password: string): Promise<void> {
    const logTag = `[AuthentikClient.setUserPassword userPk=${userPk}]`;
    console.log(`${logTag} start`);
    try {
      await this.client.post(
        `/api/v3/core/users/${userPk}/set_password/`,
        { password },
        { headers: this.getAuthHeader() },
      );
      console.log(`${logTag} succeeded`);
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      throw new Error(`setUserPassword(pk=${userPk}): ${parseAuthentikError(error)}`);
    }
  }

  async getTokensByPassword(
    username: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const logTag = `[AuthentikClient.getTokensByPassword username=${username}]`;
    console.log(`${logTag} start`);
    const scope = clientTokenScope();

    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password,
          scope,
          client_id: this.clientId,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      console.log(`${logTag} succeeded`);
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? '',
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      throw new Error(`getTokensByPassword(${username}): ${parseAuthentikError(error)}`);
    }
  }

  buildAuthUrl(state: string): string {
    const base = this.config.baseUrl.replace(/\/$/, '');
    const scope = process.env.AUTHENTIK_SCOPE || 'openid profile';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope,
      state,
    });
    return `${base}/application/o/authorize/?${params}`;
  }

  async exchangeAuthCode(
    code: string,
    codeVerifier?: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const tokenEndpoint = '/application/o/token/';
    const logTag = `[AuthentikClient.exchangeAuthCode codeVerifier=${codeVerifier ? 'yes' : 'no'}]`;
    console.log(`${logTag} start`);

    try {
      const body: Record<string, string> = {
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
      };
      if (codeVerifier) body.code_verifier = codeVerifier;

      const response = await this.client.post(tokenEndpoint, qs.stringify(body), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization:
            'Basic ' + Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64'),
        },
      });
      console.log(`${logTag} succeeded`);
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? '',
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(
        `${logTag} failed — endpoint:`,
        tokenEndpoint,
        '| status:',
        error?.response?.status,
        '| body:',
        JSON.stringify(error?.response?.data),
      );
      throw new Error(`OAuth code exchange failed: ${parseAuthentikError(error)}`);
    }
  }

  async refreshOAuthToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const logTag = '[AuthentikClient.refreshOAuthToken]';
    console.log(`${logTag} start`);
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: this.clientId,
          client_secret: this.clientSecret,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      console.log(`${logTag} succeeded`);
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? refreshToken,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      throw new Error(`OAuth token refresh failed: ${parseAuthentikError(error)}`);
    }
  }

  async buildOneTimeLoginUrl(userPk: string, state: string): Promise<string> {
    const logTag = `[AuthentikClient.buildOneTimeLoginUrl userPk=${userPk}]`;
    console.log(`${logTag} start`);
    const recoveryLink = await this.createRecoveryLink(userPk);

    const scope = clientTokenScope();

    const authorizeParams = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope,
      state,
    });

    const nextPath = `/application/o/authorize/?${authorizeParams}`;
    const sep = recoveryLink.includes('?') ? '&' : '?';
    console.log(`${logTag} succeeded`);
    return `${recoveryLink}${sep}next=${encodeURIComponent(nextPath)}`;
  }

  async createRecoveryLink(userPk: string): Promise<string> {
    const logTag = `[AuthentikClient.createRecoveryLink userPk=${userPk}]`;
    console.log(`${logTag} start`);
    try {
      const res = await this.client.post(
        `/api/v3/core/users/${userPk}/recovery/`,
        {},
        { headers: this.getAuthHeader() },
      );
      console.log(`${logTag} succeeded`);
      return res.data.link as string;
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      throw new Error(`createRecoveryLink(pk=${userPk}): ${parseAuthentikError(error)}`);
    }
  }

  async getAuthCodeViaRecovery(
    userPk: string,
    state: string,
    username?: string,
    password?: string,
  ): Promise<{ code: string; codeVerifier: string }> {
    const logTag = `[AuthentikClient.getAuthCodeViaRecovery userPk=${userPk}]`;
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

    const recoveryLink = await this.createRecoveryLink(userPk);
    const recoveryUrl = new URL(recoveryLink);
    const flowToken = recoveryUrl.searchParams.get('flow_token');
    const pathParts = recoveryUrl.pathname.split('/').filter(Boolean);
    const flowIdx = pathParts.indexOf('flow');
    const initialFlowSlug =
      flowIdx >= 0 && pathParts[flowIdx + 1] ? pathParts[flowIdx + 1] : 'default-recovery-flow';
    console.log(`${logTag} recovery link obtained, initialFlowSlug=${initialFlowSlug}`);

    const scope = clientTokenScope();
    const authorizeParams = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const nextPath = `/application/o/authorize/?${authorizeParams}`;

    const base = this.config.baseUrl.replace(/\/$/, '');
    const redirectUri = this.redirectUri;

    // Track cookies manually — simpler and more reliable than tough-cookie URL matching
    const cookieMap = new Map<string, string>();

    const parseCookieHeaders = (setCookieHeaders: string | string[] | undefined) => {
      if (!setCookieHeaders) return;
      const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
      for (const raw of list) {
        const nameValue = raw.split(';')[0].trim();
        const eqIdx = nameValue.indexOf('=');
        if (eqIdx > 0) cookieMap.set(nameValue.slice(0, eqIdx), nameValue.slice(eqIdx + 1));
      }
    };

    const getCookieHeader = () =>
      Array.from(cookieMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const doRequest = async (
      method: 'get' | 'post',
      url: string,
      body?: Record<string, unknown>,
      json = true,
    ) => {
      const cookieHeader = getCookieHeader();
      const csrfToken = cookieMap.get('csrftoken') ?? cookieMap.get('authentik_csrf') ?? '';
      const headers: Record<string, string> = {
        ...(json ? { Accept: 'application/json' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(method === 'post' && csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
      };
      const resp = await axios({
        method,
        url,
        data: body,
        maxRedirects: 0,
        validateStatus: () => true,
        headers,
        // Cookies are tracked per flow above, never by the agent, so sharing
        // the pooled connection with other calls is safe.
        httpAgent: authentikHttpAgent,
        httpsAgent: authentikHttpsAgent,
      });
      parseCookieHeaders(resp.headers['set-cookie']);
      return resp;
    };

    // If a URL points to an Authentik flow SPA, return the executor API URL for it.
    // Returns the base executor URL (no flow_token) — the session cookie tracks flow state.
    const executorUrlForHref = (href: string): string | null => {
      const m = href.match(/\/if\/flow\/([^/?#]+)\//);
      if (!m) return null;
      const slug = m[1];
      return `${base}/api/v3/flows/executor/${slug}/`;
    };

    // Summarizes one HTTP response for the per-step log below — status plus enough
    // of the payload shape (redirect target / html / json component) to trace which
    // branch will handle it next, without dumping the full body.
    const describeResp = (r: any): string => {
      if (r.status >= 300 && r.status < 400) return `redirect→${r.headers?.['location']}`;
      if (typeof r.data === 'string') return 'html';
      if (r.data && typeof r.data === 'object') {
        return `json component=${r.data.component ?? r.data.type ?? '(none)'}`;
      }
      return 'unknown';
    };

    try {
      // Initial GET includes flow_token to establish the flow session.
      // All subsequent POSTs use the base executor URL — session cookie tracks state.
      const initialGetUrl = `${base}/api/v3/flows/executor/${initialFlowSlug}/?flow_token=${flowToken}&next=${encodeURIComponent(nextPath)}`;
      let executorUrl = `${base}/api/v3/flows/executor/${initialFlowSlug}/`;
      let currentUrl = initialGetUrl;
      let resp = await doRequest('get', initialGetUrl);

      for (let step = 0; step < 20; step++) {
        console.log(`${logTag} step=${step} status=${resp.status} ${describeResp(resp)}`);

        // ── HTTP redirect ──────────────────────────────────────────────────────
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers['location'] as string;
          const resolved = location?.startsWith('http') ? location : `${base}${location}`;

          if (resolved.startsWith(redirectUri)) {
            const code = new URL(resolved).searchParams.get('code');
            if (!code) throw new Error('No authorization code in HTTP redirect');
            console.log(`${logTag} obtained authorization code at step=${step} (HTTP redirect)`);
            return { code, codeVerifier: verifier };
          }

          // Redirect into an Authentik flow SPA → use executor for that flow
          const execUrl = executorUrlForHref(resolved);
          if (execUrl) {
            executorUrl = execUrl;
            currentUrl = execUrl;
            resp = await doRequest('get', execUrl);
          } else {
            // Recovery flow completed (e.g. redirected to /if/user/). Session is now
            // established — navigate directly to the authorize endpoint to get the code.
            const authorizeUrl = `${base}${nextPath}`;
            currentUrl = authorizeUrl;
            resp = await doRequest('get', authorizeUrl, undefined, false);
          }
          continue;
        }

        // ── 200 HTML (SPA page) ───────────────────────────────────────────────
        if (resp.status === 200 && typeof resp.data === 'string') {
          const execUrl = executorUrlForHref(currentUrl);
          if (execUrl) {
            executorUrl = execUrl;
            currentUrl = execUrl;
            resp = await doRequest('get', execUrl);
            continue;
          }
          // HTML at a non-flow URL means the session is established but we haven't
          // hit the authorize endpoint yet. Navigate there now.
          if (!currentUrl.includes('/application/o/authorize/')) {
            const authorizeUrl = `${base}${nextPath}`;
            currentUrl = authorizeUrl;
            resp = await doRequest('get', authorizeUrl, undefined, false);
            continue;
          }
          throw new Error(
            `Authentik returned an HTML page at ${currentUrl} — ` +
              `ensure the application's authorization flow uses implicit consent (no user prompts)`,
          );
        }

        // ── JSON from executor ─────────────────────────────────────────────────
        if (resp.status !== 200 || typeof resp.data !== 'object' || resp.data === null) {
          throw new Error(`Unexpected Authentik response at ${currentUrl} (HTTP ${resp.status})`);
        }

        const data = resp.data as Record<string, unknown>;
        const component = data.component as string | undefined;
        const dataType = data.type as string | undefined;

        // Redirect instruction (xak-flow-redirect has no `type` field)
        if (component === 'xak-flow-redirect' || dataType === 'redirect') {
          const to = data.to as string;
          const resolved = to.startsWith('http') ? to : `${base}${to}`;

          if (resolved.startsWith(redirectUri)) {
            const code = new URL(resolved).searchParams.get('code');
            if (!code) throw new Error('No authorization code in flow redirect');
            console.log(`${logTag} obtained authorization code at step=${step} (flow redirect)`);
            return { code, codeVerifier: verifier };
          }

          const execUrl = executorUrlForHref(resolved);
          if (execUrl) {
            executorUrl = execUrl;
            currentUrl = execUrl;
            resp = await doRequest('get', execUrl);
          } else {
            // Flow finished (e.g. to /if/user/). Session established — go to authorize.
            const authorizeUrl = `${base}${nextPath}`;
            currentUrl = authorizeUrl;
            resp = await doRequest('get', authorizeUrl, undefined, false);
          }
          continue;
        }

        // Native stage — advance via POST to the current executor
        if (component) {
          if (component === 'ak-stage-flow-error') {
            const errMsg =
              (data.error as string) ??
              (data.message as string) ??
              JSON.stringify(data).slice(0, 300);
            throw new Error(`Authentik flow error: ${errMsg}`);
          }

          let postBody: Record<string, unknown>;

          if (component === 'ak-stage-identification') {
            postBody = { uid_field: username ?? '' };
          } else if (component === 'ak-stage-password') {
            postBody = { password: password ?? '' };
          } else if (component === 'ak-stage-consent') {
            const consentToken = (data.token as string) ?? '';
            const rawPermissions =
              (data.permissions as Array<{ id?: string; name?: string }>) ?? [];
            const permissions = rawPermissions.map((p) =>
              typeof p === 'string' ? p : (p.id ?? p.name ?? ''),
            );
            postBody = { token: consentToken, permissions };
          } else if (component === 'ak-stage-prompt') {
            const fields = (data.fields ?? []) as Array<{ field_key: string; type: string }>;
            const sharedPassword = crypto.randomBytes(24).toString('base64url');
            postBody = Object.fromEntries(
              fields.map((f) => [
                f.field_key,
                f.type === 'password' || f.field_key.includes('password') ? sharedPassword : '',
              ]),
            );
          } else {
            postBody = {};
          }

          console.log(`${logTag} step=${step} advancing stage component=${component}`);
          const postResp = await doRequest('post', executorUrl, postBody);

          // Authentik's executor returns 302 after each stage completes (like the SPA does).
          // On 302: if it's the final redirect_uri we're done; otherwise GET the executor
          // for the next stage — do NOT follow the redirect URL itself.
          if (postResp.status >= 300 && postResp.status < 400) {
            const location = (postResp.headers['location'] as string) ?? '';
            const resolved = location.startsWith('http') ? location : `${base}${location}`;
            if (resolved.startsWith(redirectUri)) {
              const code = new URL(resolved).searchParams.get('code');
              if (!code) throw new Error('No authorization code in POST redirect');
              console.log(`${logTag} obtained authorization code at step=${step} (POST redirect)`);
              return { code, codeVerifier: verifier };
            }
            // Stage done → fetch next stage
            resp = await doRequest('get', executorUrl);
          } else {
            resp = postResp;
          }
          continue;
        }

        throw new Error(`Unhandled flow executor response: ${JSON.stringify(data).slice(0, 300)}`);
      }

      throw new Error('Authorization code not obtained: flow executor step limit exceeded');
    } catch (err) {
      console.error(`${logTag} failed:`, err instanceof Error ? err.message : err);
      throw err;
    }
  }

  async findUserByUsername(username: string) {
    const logTag = `[AuthentikClient.findUserByUsername username=${username}]`;
    console.log(`${logTag} start`);
    try {
      const res = await this.client.get(
        `/api/v3/core/users/?username=${encodeURIComponent(username)}`,
        { headers: this.getAuthHeader() },
      );
      const user = res.data.results?.[0] ?? null;
      console.log(`${logTag} succeeded exists=${!!user}`);
      return { success: true, exists: !!user, user };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return { success: false, exists: false, user: null, error: parseAuthentikError(error) };
    }
  }

  // Like deleteUserOauthTokens, but for one application only: the same user may
  // hold tokens from other apps, which must survive. Owner and application are
  // checked on every token, so an ignored query filter cannot widen the delete.
  // Authentik only lists another user's tokens to a superuser API token.
  async deleteUserAppTokens(userPk: string, appSlug: string) {
    const logTag = `[AuthentikClient.deleteUserAppTokens userPk=${userPk} appSlug=${appSlug}]`;
    console.log(`${logTag} start`);
    if (!userPk || !appSlug) {
      console.error(`${logTag} rejected: user pk and app slug are required`);
      return { success: false as const, error: 'user pk and app slug are required' };
    }
    const endpoints = ['/api/v3/oauth2/refresh_tokens/', '/api/v3/oauth2/access_tokens/'];
    try {
      let deleted = 0;
      let total = 0;

      for (const base of endpoints) {
        // Collect every page before deleting: deleting would shift the pages.
        const pks: number[] = [];
        let page = 1;
        while (page) {
          const res = await this.client.get(
            `${base}?user=${encodeURIComponent(userPk)}&page=${page}&page_size=100`,
            { headers: this.getAuthHeader() },
          );
          const tokens: Array<{
            pk: number;
            user?: { pk: number | string };
            provider?: { assigned_application_slug?: string };
          }> = res.data?.results ?? [];
          for (const t of tokens) {
            const ownedByUser = String(t.user?.pk) === String(userPk);
            if (ownedByUser && t.provider?.assigned_application_slug === appSlug) pks.push(t.pk);
          }
          // Authentik reports next=0 on the last page.
          const next = Number(res.data?.pagination?.next ?? 0);
          page = next > page ? next : 0;
        }

        total += pks.length;
        for (const pk of pks) {
          try {
            await this.client.delete(`${base}${pk}/`, { headers: this.getAuthHeader() });
            deleted += 1;
          } catch (error: any) {
            if (error?.response?.status === 404) {
              deleted += 1;
              continue;
            }
            console.warn(
              `[AuthentikClient] failed to delete oauth token ${pk}:`,
              parseAuthentikError(error),
            );
          }
        }
      }

      console.log(`${logTag} done deleted=${deleted}/${total}`);
      if (deleted < total) {
        return { success: false as const, error: `deleted only ${deleted} of ${total} tokens` };
      }
      return { success: true as const, deleted, total };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return { success: false as const, error: parseAuthentikError(error) };
    }
  }

  // --- App Password Management ---

  /**
   * Create a device-bound app-password token
   */
  async createAppPassword(userPk: string, deviceId: string) {
    const identifier = `tg-${userPk}-${deviceId}`;
    const logTag = `[AuthentikClient.createAppPassword identifier=${identifier}]`;
    console.log(`${logTag} start`);
    try {
      try {
        await this.client.post(
          '/api/v3/core/tokens/',
          {
            identifier,
            intent: 'app_password',
            user: userPk,
            expiring: false,
          },
          { headers: this.getAuthHeader() },
        );
      } catch (createError: any) {
        const msg = parseAuthentikError(createError);
        if (!msg.toLowerCase().includes('already exists')) {
          console.error(`${logTag} failed:`, msg);
          return { success: false, error: msg };
        }
        // Token already exists — fall through to view_key retrieval below
        console.log(`${logTag} token already exists, fetching view_key`);
      }

      const keyRes = await this.client.get(`/api/v3/core/tokens/${identifier}/view_key/`, {
        headers: this.getAuthHeader(),
      });

      console.log(`${logTag} succeeded`);
      return {
        success: true,
        identifier,
        key: keyRes.data.key as string,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  /**
   * Read the key back (needed on refresh)
   */
  async getAppPasswordKey(identifier: string) {
    const logTag = `[AuthentikClient.getAppPasswordKey identifier=${identifier}]`;
    console.log(`${logTag} start`);
    try {
      const res = await this.client.get(`/api/v3/core/tokens/${identifier}/view_key/`, {
        headers: this.getAuthHeader(),
      });

      console.log(`${logTag} succeeded`);
      return {
        success: true,
        key: res.data.key as string,
      };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  /**
   * Delete the app password on logout
   */
  async deleteAppPassword(identifier: string) {
    const logTag = `[AuthentikClient.deleteAppPassword identifier=${identifier}]`;
    console.log(`${logTag} start`);
    try {
      await this.client.delete(`/api/v3/core/tokens/${identifier}/`, {
        headers: this.getAuthHeader(),
      });

      console.log(`${logTag} succeeded`);
      return { success: true };
    } catch (error: any) {
      console.error(`${logTag} failed:`, parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // --- User Management & Groups ---
  /**
   * Update custom attributes for a specific user in Authentik.
   */
  async setUserAttributes(userPk: string | number, attributes: Record<string, unknown>) {
    const logTag = `[AuthentikClient.setUserAttributes userPk=${userPk}]`;
    console.log(`${logTag} start attributes=${Object.keys(attributes).join(',')}`);
    try {
      const response = await this.client.patch(
        `/api/v3/core/users/${userPk}/`,
        { attributes },
        { headers: this.getAuthHeader() },
      );
      console.log(`${logTag} succeeded`);
      return { success: true, user: response.data };
    } catch (error: unknown) {
      console.error(`${logTag} failed:`, parseAuthentikError(error as AuthentikError));
      return { success: false, error: parseAuthentikError(error as AuthentikError) };
    }
  }
  /**
   * Find a group by name and add a user to it.
   */
  async addUserToGroup(userPk: string | number, groupName: string) {
    const logTag = `[AuthentikClient.addUserToGroup userPk=${userPk} groupName=${groupName}]`;
    console.log(`${logTag} start`);
    try {
      // 1. Find group by name
      const groups = await this.client.get(
        `/api/v3/core/groups/?name=${encodeURIComponent(groupName)}`,
        { headers: this.getAuthHeader() },
      );

      const group = groups.data.results?.[0];
      if (!group) {
        console.error(`${logTag} failed: group not found`);
        return { success: false, error: `Group '${groupName}' not found in Authentik` };
      }

      // 2. Add user to the group (Fixed endpoint from your snippet)
      await this.client.post(
        `/api/v3/core/groups/${group.pk}/add_user/`,
        { pk: userPk },
        { headers: this.getAuthHeader() },
      );

      console.log(`${logTag} succeeded`);
      return { success: true };
    } catch (error: unknown) {
      console.error(`${logTag} failed:`, parseAuthentikError(error as AuthentikError));
      return { success: false, error: parseAuthentikError(error as AuthentikError) };
    }
  }
}
