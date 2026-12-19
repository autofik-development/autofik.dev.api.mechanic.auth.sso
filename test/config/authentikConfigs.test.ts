import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace';

const hoisted = vi.hoisted(() => {
  const mockPost = vi.fn();
  const mockGet = vi.fn();
  const mockDelete = vi.fn();
  const mockPatch = vi.fn();
  const mockInterceptorUse = vi.fn();
  const mockRequestInterceptorUse = vi.fn();
  const mockCreate = vi.fn(() => ({
    post: mockPost,
    get: mockGet,
    delete: mockDelete,
    patch: mockPatch,
    interceptors: {
      request: { use: mockRequestInterceptorUse },
      response: { use: mockInterceptorUse },
    },
  }));
  // axios is used both as `axios.create(...)` (for the internal client) and
  // as a directly-callable function `axios({...})` inside getAuthCodeViaRecovery.
  const mockAxiosCallable = vi.fn();
  return {
    mockPost,
    mockGet,
    mockDelete,
    mockPatch,
    mockInterceptorUse,
    mockRequestInterceptorUse,
    mockCreate,
    mockAxiosCallable,
  };
});

vi.mock('axios', () => {
  const fn: any = hoisted.mockAxiosCallable;
  fn.create = hoisted.mockCreate;
  return { default: fn };
});

import {
  AuthentikClient,
  AuthentikConfig,
  authentikEndpointTemplate,
} from '../../src/config/authentikConfigs';
import { authentikHttpAgent, authentikHttpsAgent } from '../../src/config/authentikConnection';

const baseConfig: AuthentikConfig = {
  baseUrl: 'https://authentik.example.com/',
  clientId: 'client-id',
  clientSecret: 'client-secret',
  redirectUri: 'https://app.example.com/callback',
  apiToken: 'api-token',
};

function resetMocks() {
  hoisted.mockPost.mockReset();
  hoisted.mockGet.mockReset();
  hoisted.mockDelete.mockReset();
  hoisted.mockPatch.mockReset();
  hoisted.mockInterceptorUse.mockClear();
  hoisted.mockRequestInterceptorUse.mockClear();
  hoisted.mockCreate.mockClear();
  hoisted.mockAxiosCallable.mockReset();
}

describe('AuthentikClient', () => {
  beforeEach(() => {
    resetMocks();
  });

  describe('constructor', () => {
    it('configures axios with a trailing-slash-stripped baseURL and JSON content type', () => {
      new AuthentikClient(baseConfig);

      expect(hoisted.mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://authentik.example.com',
          timeout: 120000,
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
          httpAgent: authentikHttpAgent,
          httpsAgent: authentikHttpsAgent,
        }),
      );
      expect(hoisted.mockInterceptorUse).toHaveBeenCalledWith(
        expect.any(Function),
        expect.any(Function),
      );
    });

    it('response interceptor passes through successful responses unchanged', () => {
      new AuthentikClient(baseConfig);
      const [onFulfilled] = hoisted.mockInterceptorUse.mock.calls[0];
      const res = { data: 'ok' };
      expect(onFulfilled(res)).toBe(res);
    });

    it('response interceptor logs and rejects for non-404 errors', async () => {
      new AuthentikClient(baseConfig);
      const [, onRejected] = hoisted.mockInterceptorUse.mock.calls[0];
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = { response: { status: 500, data: { detail: 'boom' } } };

      await expect(onRejected(err)).rejects.toBe(err);
      expect(consoleErrorSpy).toHaveBeenCalledWith('Authentik API Error:', 'boom');

      consoleErrorSpy.mockRestore();
    });

    it('response interceptor does not log for 404 errors', async () => {
      new AuthentikClient(baseConfig);
      const [, onRejected] = hoisted.mockInterceptorUse.mock.calls[0];
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = { response: { status: 404, data: {} } };

      await expect(onRejected(err)).rejects.toBe(err);
      expect(consoleErrorSpy).not.toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });

  describe('registerUserByEmailProvider', () => {
    it('creates a new user and sets the password', async () => {
      hoisted.mockPost
        .mockResolvedValueOnce({ data: { pk: 1, username: 'alice' } }) // create user
        .mockResolvedValueOnce({ data: {} }); // set password

      const client = new AuthentikClient(baseConfig);
      const result = await client.registerUserByEmailProvider(
        'alice',
        'alice@example.com',
        'pw',
        'Alice',
        'Wonder',
      );

      expect(result).toEqual({
        success: true,
        user: { pk: 1, username: 'alice' },
        isNew: true,
      });
      expect(hoisted.mockPost).toHaveBeenNthCalledWith(
        1,
        '/api/v3/core/users/',
        expect.objectContaining({ username: 'alice', name: 'Alice Wonder' }),
        expect.objectContaining({ headers: { Authorization: 'Bearer api-token' } }),
      );
    });

    it('falls back to existing user when creation fails with "must be unique"', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { data: { detail: 'username must be unique' } },
      });
      hoisted.mockGet.mockResolvedValueOnce({
        data: { results: [{ pk: 2, username: 'alice' }] },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.registerUserByEmailProvider('alice', 'alice@example.com', 'pw');

      expect(result).toEqual({ success: true, user: { pk: 2, username: 'alice' }, isNew: false });
    });

    it('returns failure when existing user cannot be fetched after unique violation', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { data: { detail: 'must be unique' } },
      });
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.registerUserByEmailProvider('alice', 'alice@example.com', 'pw');

      expect(result).toEqual({
        success: false,
        error: 'User exists but cannot fetch user data',
      });
    });

    it('returns failure for non-unique-violation errors', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { data: { detail: 'Some other failure' } },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.registerUserByEmailProvider('alice', 'alice@example.com', 'pw');

      expect(result).toEqual({ success: false, error: 'Some other failure' });
    });
  });

  describe('loginUserByPhone', () => {
    it('returns a validation error when username is blank', async () => {
      const client = new AuthentikClient(baseConfig);
      const result = await client.loginUserByPhone('', 'a@b.com', 'pw');

      expect(result).toEqual({
        success: false,
        error: 'username is required to provision an Authentik user',
      });
      expect(hoisted.mockPost).not.toHaveBeenCalled();
    });

    it('creates a new user, using the username as name when first/last name are absent', async () => {
      hoisted.mockPost
        .mockResolvedValueOnce({ data: { pk: 5, username: 'bob' } })
        .mockResolvedValueOnce({ data: {} });

      const client = new AuthentikClient(baseConfig);
      const result = await client.loginUserByPhone('bob', 'bob@example.com', 'pw');

      expect(result).toEqual({ success: true, user: { pk: 5, username: 'bob' }, isNew: true });
      expect(hoisted.mockPost).toHaveBeenNthCalledWith(
        1,
        '/api/v3/core/users/',
        expect.objectContaining({ name: 'bob' }),
        expect.anything(),
      );
    });

    it('falls back to existing user when creation fails with "must be unique"', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { data: { detail: 'must be unique' } },
      });
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [{ pk: 6, username: 'bob' }] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.loginUserByPhone('bob', 'bob@example.com', 'pw');

      expect(result).toEqual({ success: true, user: { pk: 6, username: 'bob' }, isNew: false });
    });

    it('returns failure when existing user cannot be fetched', async () => {
      hoisted.mockPost.mockRejectedValueOnce({ response: { data: { detail: 'must be unique' } } });
      hoisted.mockGet.mockResolvedValueOnce({ data: {} });

      const client = new AuthentikClient(baseConfig);
      const result = await client.loginUserByPhone('bob', 'bob@example.com', 'pw');

      expect(result).toEqual({
        success: false,
        error: 'User exists but cannot fetch user data',
      });
    });

    it('returns failure for non-unique errors', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('network down'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.loginUserByPhone('bob', 'bob@example.com', 'pw');

      expect(result).toEqual({ success: false, error: 'network down' });
    });
  });

  describe('getToken', () => {
    it('returns tokens on success', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getToken('user', 'pw');

      expect(result).toEqual({
        success: true,
        accessToken: 'at',
        refreshToken: 'rt',
        expiresIn: 3600,
      });
      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/application/o/token/',
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: expect.stringContaining('Basic '),
          }),
        }),
      );
    });

    it('returns a failure result on error', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('bad credentials'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.getToken('user', 'pw');

      expect(result).toEqual({ success: false, error: 'bad credentials' });
    });
  });

  describe('refreshToken', () => {
    it('returns tokens on success', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at2', refresh_token: 'rt2', expires_in: 100 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.refreshToken('rt');

      expect(result).toEqual({
        success: true,
        accessToken: 'at2',
        refreshToken: 'rt2',
        expiresIn: 100,
      });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('expired'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.refreshToken('rt');

      expect(result).toEqual({ success: false, error: 'expired' });
    });
  });

  describe('mintToken', () => {
    it('resolves with an access token and expiry, using AUTHENTIK_SCOPE minus profile', async () => {
      process.env.AUTHENTIK_SCOPE = 'openid profile custom_scope';
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'app-at', expires_in: 999 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.mintToken('user', 'app-password-key');

      expect(result).toEqual({ accessToken: 'app-at', expiresIn: 999 });
      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).toContain('scope=openid%20custom_scope');
      expect(body).not.toContain('offline_access');

      delete process.env.AUTHENTIK_SCOPE;
    });

    it('throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce({ response: { data: { error: 'invalid_grant' } } });

      const client = new AuthentikClient(baseConfig);

      await expect(client.mintToken('user', 'bad-key')).rejects.toThrow(
        'Failed to mint token: invalid_grant',
      );
    });
  });

  describe('getUserInfo', () => {
    it('returns success with user data', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { preferred_username: 'alice' } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');

      expect(result).toEqual({ success: true, user: { preferred_username: 'alice' } });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('unauthorized'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('bad-token');

      expect(result).toEqual({ success: false, error: 'unauthorized' });
    });
  });

  describe('revokeToken', () => {
    it('returns success without a token type hint', async () => {
      hoisted.mockPost.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.revokeToken('tok');

      expect(result).toEqual({ success: true });
      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).not.toContain('token_type_hint');
    });

    it('includes the token type hint when provided', async () => {
      hoisted.mockPost.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      await client.revokeToken('tok', 'refresh_token');

      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).toContain('token_type_hint=refresh_token');
    });

    it('returns a failure result on error', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('revoke failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.revokeToken('tok');

      expect(result).toEqual({ success: false, error: 'revoke failed' });
    });
  });

  describe('deleteUserSessions', () => {
    it('returns a validation error when username or expectedUserPk is missing', async () => {
      const client = new AuthentikClient(baseConfig);

      expect(await client.deleteUserSessions('', 'pk')).toEqual({
        success: false,
        error: 'username and user pk are required to delete sessions',
      });
      expect(await client.deleteUserSessions('user', '')).toEqual({
        success: false,
        error: 'username and user pk are required to delete sessions',
      });
    });

    it('deletes only sessions owned by the expected user pk, across pages', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce({
          data: {
            results: [
              { uuid: 's1', user: 42 },
              { uuid: 's2', user: 99 }, // not owned, filtered out
            ],
          },
        })
        .mockResolvedValueOnce({ data: { results: [] } }); // no more owned sessions
      hoisted.mockDelete.mockResolvedValue({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserSessions('user', '42');

      expect(result).toEqual({ success: true, deleted: 1, total: 1 });
      expect(hoisted.mockDelete).toHaveBeenCalledWith(
        '/api/v3/core/authenticated_sessions/s1/',
        expect.anything(),
      );
    });

    it('stops paginating when a page fails to delete anything', async () => {
      hoisted.mockGet.mockResolvedValue({
        data: { results: [{ uuid: 's1', user: 42 }] },
      });
      hoisted.mockDelete.mockRejectedValue(new Error('delete failed'));
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserSessions('user', '42');

      expect(result).toEqual({ success: true, deleted: 0, total: 1 });
      expect(consoleWarnSpy).toHaveBeenCalled();

      consoleWarnSpy.mockRestore();
    });

    it('returns a failure result when the request throws', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('network error'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserSessions('user', '42');

      expect(result).toEqual({ success: false, error: 'network error' });
    });

    it('defaults to an empty session list when the response has no results field', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: {} });

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserSessions('user', '42');

      expect(result).toEqual({ success: true, deleted: 0, total: 0 });
    });
  });

  describe('findNewestSessionUuid', () => {
    it('returns a validation error when username or expectedUserPk is missing', async () => {
      const client = new AuthentikClient(baseConfig);

      expect(await client.findNewestSessionUuid('', 'pk')).toEqual({
        success: false,
        error: 'username and user pk are required to find a session',
      });
    });

    it('returns undefined uuid when no owned sessions exist', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: true, uuid: undefined });
    });

    it('returns the most recently used owned session', async () => {
      hoisted.mockGet.mockResolvedValueOnce({
        data: {
          results: [
            { uuid: 'old', user: 42, last_used: '2024-01-01T00:00:00Z' },
            { uuid: 'new', user: 42, last_used: '2024-06-01T00:00:00Z' },
            { uuid: 'other-user', user: 99, last_used: '2025-01-01T00:00:00Z' },
          ],
        },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: true, uuid: 'new' });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('boom'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: false, error: 'boom' });
    });

    it('defaults to an empty session list when the response has no results field', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: {} });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: true, uuid: undefined });
    });

    it('picks the correct newest session across multiple comparisons and treats a missing last_used as epoch 0', async () => {
      hoisted.mockGet.mockResolvedValueOnce({
        data: {
          results: [
            { uuid: 'no-date', user: 42 },
            { uuid: 'later', user: 42, last_used: '2025-01-01T00:00:00Z' },
            { uuid: 'earlier', user: 42, last_used: '2020-01-01T00:00:00Z' },
          ],
        },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: true, uuid: 'later' });
    });

    it('keeps the dated session when the candidate being compared has no last_used', async () => {
      hoisted.mockGet.mockResolvedValueOnce({
        data: {
          results: [
            { uuid: 'dated', user: 42, last_used: '2024-01-01T00:00:00Z' },
            // A session Authentik has created but never served a request for
            // reports no last_used; it must not win the newest-session race.
            { uuid: 'no-date', user: 42 },
          ],
        },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findNewestSessionUuid('user', '42');

      expect(result).toEqual({ success: true, uuid: 'dated' });
    });
  });

  describe('deleteSessionByUuid', () => {
    it('returns success on successful delete', async () => {
      hoisted.mockDelete.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteSessionByUuid('sess-1');

      expect(result).toEqual({ success: true });
    });

    it('treats a 404 as success', async () => {
      hoisted.mockDelete.mockRejectedValueOnce({ response: { status: 404 } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteSessionByUuid('sess-1');

      expect(result).toEqual({ success: true });
    });

    it('returns a failure result for other errors', async () => {
      hoisted.mockDelete.mockRejectedValueOnce({ response: { status: 500, data: { error: 'x' } } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteSessionByUuid('sess-1');

      expect(result).toEqual({ success: false, error: 'x' });
    });
  });

  describe('deleteUserAppTokens', () => {
    const token = (pk: number, slug: string, userPk: number | string = 42) => ({
      pk,
      user: { pk: userPk },
      provider: { assigned_application_slug: slug },
    });
    const page = (results: unknown[], next = 0) => ({ data: { results, pagination: { next } } });
    const deletedUrls = () => hoisted.mockDelete.mock.calls.map(([url]) => url);

    it('deletes only this application and this user, across all pages', async () => {
      hoisted.mockGet
        // refresh tokens, two pages
        .mockResolvedValueOnce(page([token(1, 'mechanic'), token(2, 'customer')], 2))
        .mockResolvedValueOnce(page([token(3, 'mechanic'), token(4, 'mechanic', 99)]))
        // access tokens
        .mockResolvedValueOnce(page([token(5, 'customer'), token(6, 'mechanic'), { pk: 7 }]));
      hoisted.mockDelete.mockResolvedValue({});

      const result = await new AuthentikClient(baseConfig).deleteUserAppTokens('42', 'mechanic');

      expect(result).toEqual({ success: true, deleted: 3, total: 3 });
      expect(hoisted.mockGet.mock.calls.map(([url]) => url)).toEqual([
        '/api/v3/oauth2/refresh_tokens/?user=42&page=1&page_size=100',
        '/api/v3/oauth2/refresh_tokens/?user=42&page=2&page_size=100',
        '/api/v3/oauth2/access_tokens/?user=42&page=1&page_size=100',
      ]);
      expect(deletedUrls()).toEqual([
        '/api/v3/oauth2/refresh_tokens/1/',
        '/api/v3/oauth2/refresh_tokens/3/',
        '/api/v3/oauth2/access_tokens/6/',
      ]);
    });

    it('counts an already deleted token as done', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce(page([token(1, 'mechanic')]))
        .mockResolvedValueOnce({ data: {} });
      hoisted.mockDelete.mockRejectedValueOnce({ response: { status: 404 } });

      const result = await new AuthentikClient(baseConfig).deleteUserAppTokens('42', 'mechanic');

      expect(result).toEqual({ success: true, deleted: 1, total: 1 });
    });

    it('reports tokens it could not delete and carries on', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce(page([token(1, 'mechanic'), token(2, 'mechanic')]))
        .mockResolvedValueOnce(page([]));
      hoisted.mockDelete
        .mockRejectedValueOnce({ response: { status: 403, data: { detail: 'no' } } })
        .mockResolvedValueOnce({});

      const result = await new AuthentikClient(baseConfig).deleteUserAppTokens('42', 'mechanic');

      expect(result).toEqual({ success: false, error: 'deleted only 1 of 2 tokens' });
      expect(hoisted.mockDelete).toHaveBeenCalledTimes(2);
    });

    it('returns a failure when listing fails', async () => {
      hoisted.mockGet.mockRejectedValueOnce({ response: { status: 500, data: { error: 'x' } } });

      const result = await new AuthentikClient(baseConfig).deleteUserAppTokens('42', 'mechanic');

      expect(result).toEqual({ success: false, error: 'x' });
    });

    it.each([
      ['', 'mechanic'],
      ['42', ''],
    ])('refuses user "%s" with app "%s" without calling Authentik', async (userPk, slug) => {
      const result = await new AuthentikClient(baseConfig).deleteUserAppTokens(userPk, slug);

      expect(result.success).toBe(false);
      expect(hoisted.mockGet).not.toHaveBeenCalled();
      expect(hoisted.mockDelete).not.toHaveBeenCalled();
    });
  });

  describe('deleteUserOauthTokens', () => {
    it('deletes tokens across both endpoints', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce({ data: { results: [{ pk: 1 }] } }) // refresh page 1
        .mockResolvedValueOnce({ data: { results: [] } }) // refresh page 2 (stop)
        .mockResolvedValueOnce({ data: { results: [{ pk: 2 }] } }) // access page 1
        .mockResolvedValueOnce({ data: { results: [] } }); // access page 2 (stop)
      hoisted.mockDelete.mockResolvedValue({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserOauthTokens('user-pk');

      expect(result).toEqual({ success: true, deleted: 2, total: 2 });
    });

    it('stops paginating a given endpoint when a page fails entirely, and logs a warning', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce({ data: { results: [{ pk: 1 }] } })
        .mockResolvedValueOnce({ data: { results: [] } });
      hoisted.mockDelete.mockRejectedValue(new Error('cannot delete'));
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserOauthTokens('user-pk');

      expect(result.success).toBe(true);
      expect(result.deleted).toBe(0);
      expect(consoleWarnSpy).toHaveBeenCalled();

      consoleWarnSpy.mockRestore();
    });

    it('returns a failure result when the request throws', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('network down'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserOauthTokens('user-pk');

      expect(result).toEqual({ success: false, error: 'network down' });
    });

    it('defaults to an empty token list for an endpoint when its response has no results field', async () => {
      hoisted.mockGet
        .mockResolvedValueOnce({ data: {} }) // refresh_tokens: no results field
        .mockResolvedValueOnce({ data: {} }); // access_tokens: no results field

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteUserOauthTokens('user-pk');

      expect(result).toEqual({ success: true, deleted: 0, total: 0 });
    });
  });

  describe('getLatestAccessTokenPk', () => {
    it('returns null when there are no tokens', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getLatestAccessTokenPk('user-pk');

      expect(result).toEqual({ success: true, pk: null });
    });

    it('returns the highest pk among the returned tokens', async () => {
      hoisted.mockGet.mockResolvedValueOnce({
        data: { results: [{ pk: 5 }, { pk: 9 }, { pk: 3 }] },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getLatestAccessTokenPk('user-pk');

      expect(result).toEqual({ success: true, pk: 9 });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('boom'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.getLatestAccessTokenPk('user-pk');

      expect(result).toEqual({ success: false, pk: null, error: 'boom' });
    });

    it('defaults to null pk when the response has no results field', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: {} });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getLatestAccessTokenPk('user-pk');

      expect(result).toEqual({ success: true, pk: null });
    });
  });

  describe('deleteAccessTokenByPk', () => {
    it('returns success on successful delete', async () => {
      hoisted.mockDelete.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteAccessTokenByPk(1);

      expect(result).toEqual({ success: true });
    });

    it('treats a 404 as success', async () => {
      hoisted.mockDelete.mockRejectedValueOnce({ response: { status: 404 } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteAccessTokenByPk(1);

      expect(result).toEqual({ success: true });
    });

    it('returns a failure result for other errors', async () => {
      hoisted.mockDelete.mockRejectedValueOnce(new Error('server error'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteAccessTokenByPk(1);

      expect(result).toEqual({ success: false, error: 'server error' });
    });
  });

  describe('setUserPassword', () => {
    it('resolves on success', async () => {
      hoisted.mockPost.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      await expect(client.setUserPassword('pk1', 'newpw')).resolves.toBeUndefined();
    });

    it('throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('cannot set'));

      const client = new AuthentikClient(baseConfig);
      await expect(client.setUserPassword('pk1', 'newpw')).rejects.toThrow(
        'setUserPassword(pk=pk1): cannot set',
      );
    });
  });

  describe('getTokensByPassword', () => {
    it('resolves with tokens on success', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'rt', expires_in: 60 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getTokensByPassword('user', 'pw');

      expect(result).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresIn: 60 });
    });

    it('defaults refreshToken to empty string when absent', async () => {
      hoisted.mockPost.mockResolvedValueOnce({ data: { access_token: 'at', expires_in: 60 } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getTokensByPassword('user', 'pw');

      expect(result.refreshToken).toBe('');
    });

    it('throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('invalid password'));

      const client = new AuthentikClient(baseConfig);
      await expect(client.getTokensByPassword('user', 'pw')).rejects.toThrow(
        'getTokensByPassword(user): invalid password',
      );
    });
  });

  describe('buildAuthUrl', () => {
    it('builds an authorize URL with default scope', () => {
      const client = new AuthentikClient(baseConfig);
      const url = client.buildAuthUrl('my-state');

      expect(url).toContain('https://authentik.example.com/application/o/authorize/?');
      expect(url).toContain('response_type=code');
      expect(url).toContain('client_id=client-id');
      expect(url).toContain('state=my-state');
      expect(url).toContain('scope=openid+profile');
    });

    it('uses AUTHENTIK_SCOPE env var when set', () => {
      process.env.AUTHENTIK_SCOPE = 'openid custom';
      const client = new AuthentikClient(baseConfig);
      const url = client.buildAuthUrl('state');

      expect(url).toContain('scope=openid+custom');

      delete process.env.AUTHENTIK_SCOPE;
    });
  });

  describe('exchangeAuthCode', () => {
    it('resolves with tokens on success, including code_verifier when provided', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'rt', expires_in: 300 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.exchangeAuthCode('auth-code', 'verifier');

      expect(result).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresIn: 300 });
      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).toContain('code_verifier=verifier');
    });

    it('omits code_verifier when not provided and defaults refreshToken', async () => {
      hoisted.mockPost.mockResolvedValueOnce({ data: { access_token: 'at', expires_in: 300 } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.exchangeAuthCode('auth-code');

      expect(result.refreshToken).toBe('');
      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).not.toContain('code_verifier');
    });

    it('logs details and throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { status: 400, data: { error: 'invalid_grant' } },
      });
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = new AuthentikClient(baseConfig);
      await expect(client.exchangeAuthCode('bad-code')).rejects.toThrow(
        'OAuth code exchange failed: invalid_grant',
      );
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });

  describe('refreshOAuthToken', () => {
    it('resolves with tokens, falling back to the provided refreshToken when absent in response', async () => {
      hoisted.mockPost.mockResolvedValueOnce({ data: { access_token: 'at', expires_in: 300 } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.refreshOAuthToken('old-rt');

      expect(result).toEqual({ accessToken: 'at', refreshToken: 'old-rt', expiresIn: 300 });
    });

    it('uses the new refresh token when present in the response', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'new-rt', expires_in: 300 },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.refreshOAuthToken('old-rt');

      expect(result.refreshToken).toBe('new-rt');
    });

    it('throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('refresh failed'));

      const client = new AuthentikClient(baseConfig);
      await expect(client.refreshOAuthToken('old-rt')).rejects.toThrow(
        'OAuth token refresh failed: refresh failed',
      );
    });
  });

  describe('createRecoveryLink', () => {
    it('returns the recovery link on success', async () => {
      hoisted.mockPost.mockResolvedValueOnce({ data: { link: 'https://link' } });

      const client = new AuthentikClient(baseConfig);
      const link = await client.createRecoveryLink('pk1');

      expect(link).toBe('https://link');
    });

    it('throws a wrapped error on failure', async () => {
      hoisted.mockPost.mockRejectedValueOnce(new Error('recovery failed'));

      const client = new AuthentikClient(baseConfig);
      await expect(client.createRecoveryLink('pk1')).rejects.toThrow(
        'createRecoveryLink(pk=pk1): recovery failed',
      );
    });
  });

  describe('buildOneTimeLoginUrl', () => {
    it('combines the recovery link with a next= authorize path', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { link: 'https://authentik.example.com/recovery/xyz' },
      });

      const client = new AuthentikClient(baseConfig);
      const url = await client.buildOneTimeLoginUrl('pk1', 'state-1');

      expect(url).toContain('https://authentik.example.com/recovery/xyz?next=');
      expect(url).toContain(encodeURIComponent('/application/o/authorize/'));
    });

    it('uses & to append next= when the recovery link already has a query string', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { link: 'https://authentik.example.com/recovery/xyz?foo=bar' },
      });

      const client = new AuthentikClient(baseConfig);
      const url = await client.buildOneTimeLoginUrl('pk1', 'state-1');

      expect(url).toContain('?foo=bar&next=');
    });
  });

  describe('findUserByUsername', () => {
    it('returns exists:true with the user when found', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [{ pk: 1, username: 'alice' }] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findUserByUsername('alice');

      expect(result).toEqual({ success: true, exists: true, user: { pk: 1, username: 'alice' } });
    });

    it('returns exists:false with a null user when not found', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.findUserByUsername('nobody');

      expect(result).toEqual({ success: true, exists: false, user: null });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('lookup failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.findUserByUsername('alice');

      expect(result).toEqual({
        success: false,
        exists: false,
        user: null,
        error: 'lookup failed',
      });
    });
  });

  describe('createAppPassword', () => {
    it('creates the token and returns the retrieved key', async () => {
      hoisted.mockPost.mockResolvedValueOnce({});
      hoisted.mockGet.mockResolvedValueOnce({ data: { key: 'app-key-1' } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.createAppPassword('pk1', 'device-1');

      expect(result).toEqual({
        success: true,
        identifier: 'tg-pk1-device-1',
        key: 'app-key-1',
      });
    });

    it('falls through to key retrieval when the token already exists', async () => {
      hoisted.mockPost.mockRejectedValueOnce({
        response: { data: { detail: 'Token already exists.' } },
      });
      hoisted.mockGet.mockResolvedValueOnce({ data: { key: 'existing-key' } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.createAppPassword('pk1', 'device-1');

      expect(result).toEqual({
        success: true,
        identifier: 'tg-pk1-device-1',
        key: 'existing-key',
      });
    });

    it('returns failure for creation errors other than already-exists', async () => {
      hoisted.mockPost.mockRejectedValueOnce({ response: { data: { detail: 'quota exceeded' } } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.createAppPassword('pk1', 'device-1');

      expect(result).toEqual({ success: false, error: 'quota exceeded' });
    });

    it('returns failure when the outer try block throws (e.g. key retrieval fails)', async () => {
      hoisted.mockPost.mockResolvedValueOnce({});
      hoisted.mockGet.mockRejectedValueOnce(new Error('key fetch failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.createAppPassword('pk1', 'device-1');

      expect(result).toEqual({ success: false, error: 'key fetch failed' });
    });
  });

  describe('getAppPasswordKey', () => {
    it('returns the key on success', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { key: 'the-key' } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAppPasswordKey('tg-pk1-device1');

      expect(result).toEqual({ success: true, key: 'the-key' });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('not found'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAppPasswordKey('tg-pk1-device1');

      expect(result).toEqual({ success: false, error: 'not found' });
    });
  });

  describe('deleteAppPassword', () => {
    it('returns success on delete', async () => {
      hoisted.mockDelete.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteAppPassword('tg-pk1-device1');

      expect(result).toEqual({ success: true });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockDelete.mockRejectedValueOnce(new Error('delete failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.deleteAppPassword('tg-pk1-device1');

      expect(result).toEqual({ success: false, error: 'delete failed' });
    });
  });

  describe('setUserAttributes', () => {
    it('returns the updated user on success', async () => {
      hoisted.mockPatch.mockResolvedValueOnce({ data: { pk: 1, attributes: { foo: 'bar' } } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.setUserAttributes(1, { foo: 'bar' });

      expect(result).toEqual({ success: true, user: { pk: 1, attributes: { foo: 'bar' } } });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockPatch.mockRejectedValueOnce(new Error('patch failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.setUserAttributes(1, { foo: 'bar' });

      expect(result).toEqual({ success: false, error: 'patch failed' });
    });
  });

  describe('addUserToGroup', () => {
    it('finds the group by name and adds the user', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [{ pk: 10 }] } });
      hoisted.mockPost.mockResolvedValueOnce({});

      const client = new AuthentikClient(baseConfig);
      const result = await client.addUserToGroup(1, 'admins');

      expect(result).toEqual({ success: true });
      expect(hoisted.mockPost).toHaveBeenCalledWith(
        '/api/v3/core/groups/10/add_user/',
        { pk: 1 },
        expect.anything(),
      );
    });

    it('returns failure when the group is not found', async () => {
      hoisted.mockGet.mockResolvedValueOnce({ data: { results: [] } });

      const client = new AuthentikClient(baseConfig);
      const result = await client.addUserToGroup(1, 'ghost-group');

      expect(result).toEqual({ success: false, error: "Group 'ghost-group' not found in Authentik" });
    });

    it('returns a failure result on error', async () => {
      hoisted.mockGet.mockRejectedValueOnce(new Error('lookup failed'));

      const client = new AuthentikClient(baseConfig);
      const result = await client.addUserToGroup(1, 'admins');

      expect(result).toEqual({ success: false, error: 'lookup failed' });
    });
  });

  describe('parseAuthentikError (exercised via getUserInfo)', () => {
    it('falls back to a generic message when the rejected value itself is falsy', async () => {
      hoisted.mockGet.mockRejectedValueOnce(undefined);
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({ success: false, error: 'Unknown Authentik error' });
    });

    it('falls back to a generic message when there is no response and no message', async () => {
      hoisted.mockGet.mockRejectedValueOnce({});
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({ success: false, error: 'Unknown Authentik error' });
    });

    it('uses error_description when detail is absent', async () => {
      hoisted.mockGet.mockRejectedValueOnce({
        response: { data: { error_description: 'the description' } },
      });
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({ success: false, error: 'the description' });
    });

    it('flattens an error data object with array and scalar fields when no detail/error_description/error key is present', async () => {
      hoisted.mockGet.mockRejectedValueOnce({
        response: { data: { field: ['bad', 'value'], other: 'oops' } },
      });
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({ success: false, error: 'field: bad, value | other: oops' });
    });

    it('returns an empty string when the error data object has no own keys', async () => {
      hoisted.mockGet.mockRejectedValueOnce({ response: { data: {} } });
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({ success: false, error: '' });
    });

    it('falls back to the axios message when the response body is a non-object', async () => {
      // A proxy or WAF in front of Authentik answers with an HTML body rather
      // than the usual JSON envelope, so there is nothing to flatten.
      hoisted.mockGet.mockRejectedValueOnce({
        response: { data: '<html><body>502 Bad Gateway</body></html>' },
        message: 'Request failed with status code 502',
      });
      const client = new AuthentikClient(baseConfig);
      const result = await client.getUserInfo('token');
      expect(result).toEqual({
        success: false,
        error: 'Request failed with status code 502',
      });
    });
  });

  describe('clientTokenScope edge cases (exercised via getTokensByPassword)', () => {
    it('adds a missing "openid" scope and appends offline_access when both are absent from a custom AUTHENTIK_SCOPE', async () => {
      process.env.AUTHENTIK_SCOPE = 'profile custom1 custom2';
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'rt', expires_in: 60 },
      });

      const client = new AuthentikClient(baseConfig);
      await client.getTokensByPassword('user', 'pw');

      const body = hoisted.mockPost.mock.calls[0][1] as string;
      expect(body).toContain('scope=custom1%20custom2%20openid%20offline_access');

      delete process.env.AUTHENTIK_SCOPE;
    });
  });

  describe('empty clientId/clientSecret/redirectUri fallback', () => {
    it('falls back to empty strings when neither mechanic_freeland_* nor base fields are configured', () => {
      const client = new AuthentikClient({ baseUrl: 'https://authentik.example.com', apiToken: 'tok' });
      const url = client.buildAuthUrl('state');
      const query = new URL(url).searchParams;

      expect(query.get('client_id')).toBe('');
      expect(query.get('redirect_uri')).toBe('');
    });

    it('uses an empty clientSecret in the Basic auth header when unset', async () => {
      hoisted.mockPost.mockResolvedValueOnce({
        data: { access_token: 'at', refresh_token: 'rt', expires_in: 1 },
      });
      const client = new AuthentikClient({ baseUrl: 'https://authentik.example.com', apiToken: 'tok' });

      await client.getToken('user', 'pw');

      const config = hoisted.mockPost.mock.calls[0][2] as { headers: Record<string, string> };
      expect(config.headers.Authorization).toBe('Basic ' + Buffer.from(':').toString('base64'));
    });
  });

  describe('getAuthHeader / apiToken requirement', () => {
    it('rejects with a clear error message when apiToken is missing (surfaced via findUserByUsername)', async () => {
      const client = new AuthentikClient({ ...baseConfig, apiToken: undefined });
      const result = await client.findUserByUsername('alice');

      expect(result).toEqual({
        success: false,
        exists: false,
        user: null,
        error: 'Missing AUTHENTIK_API_TOKEN',
      });
      expect(hoisted.mockGet).not.toHaveBeenCalled();
    });
  });

  describe('getAuthCodeViaRecovery', () => {
    function mockRecoveryLink(link: string) {
      hoisted.mockPost.mockResolvedValueOnce({ data: { link } });
    }

    const recoveryLink =
      'https://authentik.example.com/if/flow/default-recovery-flow/?flow_token=tok123';

    it('returns the code immediately when the initial GET redirects straight to redirectUri', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 302,
        headers: { location: `${baseConfig.redirectUri}?code=abc123` },
        data: undefined,
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('abc123');
      expect(result.codeVerifier).toEqual(expect.any(String));
    });

    it('sends the flow over the shared pooled connection the heartbeat keeps open', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 302,
        headers: { location: `${baseConfig.redirectUri}?code=abc123` },
        data: undefined,
      });

      await new AuthentikClient(baseConfig).getAuthCodeViaRecovery('pk1', 'state-1');

      expect(hoisted.mockAxiosCallable).toHaveBeenCalledWith(
        expect.objectContaining({
          httpAgent: authentikHttpAgent,
          httpsAgent: authentikHttpsAgent,
        }),
      );
    });

    it('ignores Set-Cookie entries that carry no usable name=value pair', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 302,
          headers: {
            // A bare attribute and an empty cookie name are both unusable —
            // neither may reach the jar that later requests replay.
            'set-cookie': ['sessionid=abc; Path=/', 'HttpOnly', '=orphan-value'],
            location: '/if/flow/second-flow/',
          },
          data: undefined,
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=cookie-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('cookie-code');
      const followUp = hoisted.mockAxiosCallable.mock.calls[1][0];
      expect(followUp.headers.Cookie).toBe('sessionid=abc');
    });

    it('throws when the HTTP redirect targets redirectUri but has no code param', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 302,
        headers: { location: `${baseConfig.redirectUri}` },
        data: undefined,
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'No authorization code in HTTP redirect',
      );
    });

    it('follows an HTTP redirect into another flow SPA, then resolves on the next redirect', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: '/if/flow/second-flow/' },
          data: undefined,
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=chained-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('chained-code');
    });

    it('navigates to the authorize endpoint when an HTTP redirect completes the recovery flow (non-flow, non-target URL)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: '/if/user/' },
          data: undefined,
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=final-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('final-code');
    });

    it('follows an HTML page pointing at a flow SPA to the executor URL', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<html>SPA shell</html>',
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=from-html-flow` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('from-html-flow');
    });

    it('navigates to authorize when HTML appears at a non-flow, non-authorize URL', async () => {
      // Recovery link itself is NOT a /if/flow/ URL, so currentUrl (initial GET url)
      // is not a flow URL either — HTML at that URL should trigger a navigate-to-authorize.
      mockRecoveryLink('https://authentik.example.com/if/user/?flow_token=tok123');
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<html>established session</html>',
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=nav-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('nav-code');
    });

    it('throws when HTML is returned at the authorize URL itself', async () => {
      mockRecoveryLink('https://authentik.example.com/if/user/?flow_token=tok123');
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<html>established session</html>',
        })
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<html>consent page HTML at authorize</html>',
        });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        /Authentik returned an HTML page/,
      );
    });

    it('throws on an unexpected non-200/non-redirect/non-object response', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 500,
        headers: {},
        data: null,
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        /Unexpected Authentik response/,
      );
    });

    it('resolves the code from an xak-flow-redirect JSON instruction pointing at redirectUri', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { component: 'xak-flow-redirect', to: `${baseConfig.redirectUri}?code=json-code` },
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('json-code');
    });

    it('throws when the xak-flow-redirect target has no code', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { component: 'xak-flow-redirect', to: `${baseConfig.redirectUri}` },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'No authorization code in flow redirect',
      );
    });

    it('follows a `type: redirect` JSON instruction into another flow SPA (relative URL)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { type: 'redirect', to: '/if/flow/second-flow/' },
        })
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'xak-flow-redirect', to: `${baseConfig.redirectUri}?code=deep-code` },
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('deep-code');
    });

    it('navigates to authorize when a `type: redirect` JSON instruction finishes the flow (non-flow target)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { type: 'redirect', to: '/if/user/' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=finished-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('finished-code');
    });

    it('throws with the stage error message on ak-stage-flow-error', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { component: 'ak-stage-flow-error', error: 'flow crashed' },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'Authentik flow error: flow crashed',
      );
    });

    it('falls back to message then a JSON dump on ak-stage-flow-error without an error field', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { component: 'ak-stage-flow-error', message: 'stage failed message' },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'Authentik flow error: stage failed message',
      );
    });

    it('POSTs the username for ak-stage-identification and continues via the redirect', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-identification' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=ident-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1', 'someuser');

      expect(result.code).toBe('ident-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find(
        (c) => c[0].method === 'post',
      );
      expect(postCall[0].data).toEqual({ uid_field: 'someuser' });
    });

    it('POSTs the password for ak-stage-password and re-fetches the stage on a non-redirect POST response', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-password' },
        })
        .mockResolvedValueOnce({
          // POST response: not a redirect -> resp = postResp, loop continues re-processing it
          status: 200,
          headers: {},
          data: { component: 'xak-flow-redirect', to: `${baseConfig.redirectUri}?code=pw-code` },
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1', 'user', 'pw');

      expect(result.code).toBe('pw-code');
    });

    it('POSTs consent with token and normalized permissions (string and object forms)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: {
            component: 'ak-stage-consent',
            token: 'consent-token',
            permissions: ['read', { id: 'write' }, { name: 'admin' }, {}],
          },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=consent-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('consent-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find(
        (c) => c[0].method === 'post',
      );
      expect(postCall[0].data).toEqual({
        token: 'consent-token',
        permissions: ['read', 'write', 'admin', ''],
      });
    });

    it('POSTs prompt fields, filling password-type/named fields with a generated value and others blank', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: {
            component: 'ak-stage-prompt',
            fields: [
              { field_key: 'username', type: 'text' },
              { field_key: 'password', type: 'password' },
              { field_key: 'password_repeat', type: 'text' },
            ],
          },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=prompt-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('prompt-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find(
        (c) => c[0].method === 'post',
      );
      const body = postCall[0].data as Record<string, string>;
      expect(body.username).toBe('');
      expect(body.password).not.toBe('');
      expect(body.password_repeat).not.toBe('');
    });

    it('POSTs an empty body for an unrecognized component', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-something-unknown' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=unknown-stage-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('unknown-stage-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find(
        (c) => c[0].method === 'post',
      );
      expect(postCall[0].data).toEqual({});
    });

    it('throws when the POST redirect targets redirectUri without a code', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-identification' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: baseConfig.redirectUri },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'No authorization code in POST redirect',
      );
    });

    it('tracks cookies (including CSRF token) across requests via Set-Cookie headers', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: { 'set-cookie': ['csrftoken=abc123; Path=/', 'sessionid=xyz; HttpOnly'] },
          data: { component: 'ak-stage-identification' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=cookie-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('cookie-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find(
        (c) => c[0].method === 'post',
      );
      expect(postCall[0].headers.Cookie).toContain('csrftoken=abc123');
      expect(postCall[0].headers.Cookie).toContain('sessionid=xyz');
      expect(postCall[0].headers['X-CSRFToken']).toBe('abc123');
    });

    it('handles a single Set-Cookie header string (not an array)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: { 'set-cookie': 'csrftoken=solo; Path=/' },
          data: { component: 'ak-stage-identification' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=solo-cookie-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('solo-cookie-code');
    });

    it('throws when the flow executor response has no component and is not a redirect instruction', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { unexpected: 'shape' },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        /Unhandled flow executor response/,
      );
    });

    it('throws once the step limit is exceeded without resolving', async () => {
      mockRecoveryLink(recoveryLink);
      // Every GET returns the identification stage again; every POST also returns
      // the identification stage (status 200, non-redirect) so the loop never
      // terminates naturally and must hit the 20-step ceiling.
      hoisted.mockAxiosCallable.mockResolvedValue({
        status: 200,
        headers: {},
        data: { component: 'ak-stage-identification' },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        'Authorization code not obtained: flow executor step limit exceeded',
      );
    });

    it('falls back to a JSON dump of the stage data when neither error nor message fields are present on ak-stage-flow-error', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: { component: 'ak-stage-flow-error', unexpected_field: 'x' },
      });

      const client = new AuthentikClient(baseConfig);
      await expect(client.getAuthCodeViaRecovery('pk1', 'state-1')).rejects.toThrow(
        /Authentik flow error: .*unexpected_field/,
      );
    });

    it('defaults the password field to an empty string when no password argument is given', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-password' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=no-pw-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1', 'user');

      expect(result.code).toBe('no-pw-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find((c) => c[0].method === 'post');
      expect(postCall[0].data).toEqual({ password: '' });
    });

    it('defaults token to empty string and permissions to an empty array when absent from the consent stage', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-consent' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=consent-default-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('consent-default-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find((c) => c[0].method === 'post');
      expect(postCall[0].data).toEqual({ token: '', permissions: [] });
    });

    it('defaults fields to an empty array when absent from the prompt stage', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-prompt' },
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=prompt-default-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('prompt-default-code');
      const postCall = hoisted.mockAxiosCallable.mock.calls.find((c) => c[0].method === 'post');
      expect(postCall[0].data).toEqual({});
    });

    it('re-fetches the current stage when a POST redirect has no location header (defaults to empty string, non-http)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: { component: 'ak-stage-identification' },
        })
        .mockResolvedValueOnce({
          // POST redirect with no location header at all.
          status: 302,
          headers: {},
          data: undefined,
        })
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=refetched-code` },
          data: undefined,
        });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1', 'user');

      expect(result.code).toBe('refetched-code');
    });

    it('passes a validateStatus function to axios that accepts any status code (matching real axios behavior)', async () => {
      mockRecoveryLink(recoveryLink);
      hoisted.mockAxiosCallable.mockImplementationOnce((config: any) => {
        expect(config.validateStatus(999)).toBe(true);
        return Promise.resolve({
          status: 302,
          headers: { location: `${baseConfig.redirectUri}?code=validate-status-code` },
          data: undefined,
        });
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('validate-status-code');
    });

    it('uses "default-recovery-flow" as the slug when the recovery link has no /flow/ path segment', async () => {
      mockRecoveryLink('https://authentik.example.com/if/user/?flow_token=tok999');
      hoisted.mockAxiosCallable.mockResolvedValueOnce({
        status: 302,
        headers: { location: `${baseConfig.redirectUri}?code=default-slug-code` },
        data: undefined,
      });

      const client = new AuthentikClient(baseConfig);
      const result = await client.getAuthCodeViaRecovery('pk1', 'state-1');

      expect(result.code).toBe('default-slug-code');
      const initialCallUrl = hoisted.mockAxiosCallable.mock.calls[0][0].url as string;
      expect(initialCallUrl).toContain('/api/v3/flows/executor/default-recovery-flow/');
    });
  });
});

describe('authentikEndpointTemplate', () => {
  it.each([
    ['/api/v3/core/users/', '/api/v3/core/users/'],
    ['/api/v3/core/users/?username=85512345678', '/api/v3/core/users/'],
    ['/api/v3/core/users/42/set_password/', '/api/v3/core/users/{id}/set_password/'],
    ['/api/v3/core/users/42/', '/api/v3/core/users/{id}/'],
    [
      '/api/v3/core/authenticated_sessions/1c9a2f0e-6a43-4f7b-9d3e-0b8e5b8f2a11/',
      '/api/v3/core/authenticated_sessions/{id}/',
    ],
    ['/api/v3/core/tokens/tg-42-device-abc/view_key/', '/api/v3/core/tokens/{id}/view_key/'],
    ['/api/v3/oauth2/access_tokens/?user=42&ordering=-pk', '/api/v3/oauth2/access_tokens/'],
    ['/api/v3/oauth2/access_tokens/7/', '/api/v3/oauth2/access_tokens/{id}/'],
    ['/api/v3/core/groups/3/add_user/', '/api/v3/core/groups/{id}/add_user/'],
    ['/application/o/token/', '/application/o/token/'],
    ['https://authentik.example.com/api/v3/core/users/42/?x=1', '/api/v3/core/users/{id}/'],
    [undefined, ''],
  ])('maps %j to %j', (url, expected) => {
    expect(authentikEndpointTemplate(url)).toBe(expected);
  });
});

describe('AuthentikClient request spans', () => {
  const exporter = new InMemorySpanExporter();

  // The client's tracer was taken from the global API at import time; it
  // starts delegating to this provider once it is registered globally.
  beforeAll(() => {
    trace.setGlobalTracerProvider(
      new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] }),
    );
  });

  afterAll(() => {
    trace.disable();
  });

  beforeEach(() => {
    resetMocks();
    exporter.reset();
  });

  function interceptors() {
    new AuthentikClient(baseConfig);
    const [onRequest] = hoisted.mockRequestInterceptorUse.mock.calls[0];
    const [onFulfilled, onRejected] = hoisted.mockInterceptorUse.mock.calls[0];
    return { onRequest, onFulfilled, onRejected };
  }

  it('names the span after the route template — no query string, ids or phone number', () => {
    const { onRequest, onFulfilled } = interceptors();

    const config = onRequest({ method: 'get', url: '/api/v3/core/users/?username=85512345678' });
    onFulfilled({ config });

    const [span] = exporter.getFinishedSpans();
    expect(span.name).toBe('authentik.GET /api/v3/core/users/');
    expect(span.attributes).toEqual({
      'peer.service': 'authentik',
      'authentik.endpoint': '/api/v3/core/users/',
    });
    expect(span.status.code).toBe(SpanStatusCode.OK);
    expect(JSON.stringify(span.attributes)).not.toContain('85512345678');
  });

  it('templates object lookups and records failures on the span', async () => {
    const { onRequest, onRejected } = interceptors();
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const config = onRequest({
      method: 'delete',
      url: '/api/v3/core/tokens/tg-42-device-abc/',
    });
    const err = { config, response: { status: 500, data: { detail: 'boom' } } };
    await expect(onRejected(err)).rejects.toBe(err);

    const [span] = exporter.getFinishedSpans();
    expect(span.name).toBe('authentik.DELETE /api/v3/core/tokens/{id}/');
    expect(span.attributes['error.message']).toBe('boom');
    expect(span.status).toEqual({ code: SpanStatusCode.ERROR, message: 'boom' });
    expect(
      JSON.stringify({ name: span.name, attributes: span.attributes, events: span.events }),
    ).not.toContain('device-abc');

    consoleErrorSpy.mockRestore();
  });
});
