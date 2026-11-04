// Full /api/user journey: OTP login -> profile verification/info -> vehicle CRUD ->
// session refresh -> logout. Mirrors the real mobile-app flow so the load
// test measures the same request chain a user actually makes.
//
// Requires the target server to run with TELEGRAM_GATEWAY_TEST=true (see
// src/services/userOtpService.ts) so OTP verification always accepts the
// fixed test code "12345" instead of round-tripping a real Telegram message.
// Every login still exercises the real Authentik provisioning/token-issuance
// path — there is no bypass for that half of the flow.
import http from 'k6/http';
import { check, group } from 'k6';
import { BASE_URL, JSON_HEADERS, authHeaders } from '../lib/http.js';
import { randomDeviceId } from '../lib/identity.js';
import {
  otpRequestDuration,
  otpVerifyDuration,
  profileDuration,
  vehicleDuration,
  refreshDuration,
  logoutDuration,
  journeyErrors,
} from '../lib/metrics.js';

const TEST_OTP_CODE = '12345';
const SKIP_REFRESH = (__ENV.SKIP_REFRESH || '').toLowerCase() === 'true';
const SKIP_LOGOUT = (__ENV.SKIP_LOGOUT || '').toLowerCase() === 'true';

function record(res, trend, checkName, extraChecks = {}) {
  trend.add(res.timings.duration);
  const ok = check(res, {
    [checkName]: (r) => r.status >= 200 && r.status < 300,
    ...extraChecks,
  });
  journeyErrors.add(!ok);
  return ok;
}

function recordProfileVerification(res) {
  profileDuration.add(res.timings.duration);
  const ok = check(res, {
    'profile verification response is valid': (r) =>
      (r.status >= 200 && r.status < 300) ||
      (r.status === 401 && r.json('message') === 'profile not complete'),
  });
  journeyErrors.add(!ok);
  return ok;
}

// Bootstraps a phone number into a real user in one shot (request + verify).
// Used by setup() to build the reusable account pool — not on the hot path.
export function provisionAccount(phone) {
  const deviceId = `seed-${phone}`;
  const requestRes = http.post(
    `${BASE_URL}/api/user/otp/request`,
    JSON.stringify({ phone }),
    { headers: JSON_HEADERS, tags: { name: 'setup_otp_request' } },
  );
  if (requestRes.status !== 200) {
    throw new Error(`setup: otp/request failed for ${phone}: ${requestRes.status} ${requestRes.body}`);
  }
  const requestId = requestRes.json('data.requestId');

  const verifyRes = http.post(
    `${BASE_URL}/api/user/otp/verify`,
    JSON.stringify({ requestId, code: TEST_OTP_CODE, deviceId }),
    { headers: JSON_HEADERS, tags: { name: 'setup_otp_verify' } },
  );
  if (verifyRes.status !== 200) {
    throw new Error(`setup: otp/verify failed for ${phone}: ${verifyRes.status} ${verifyRes.body}`);
  }
  return phone;
}

function loginWithOtp(phone) {
  let refreshToken;

  group('otp_login', () => {
    const deviceId = randomDeviceId();

    const requestRes = http.post(
      `${BASE_URL}/api/user/otp/request`,
      JSON.stringify({ phone }),
      { headers: JSON_HEADERS, tags: { name: 'otp_request' } },
    );
    const requestOk = record(requestRes, otpRequestDuration, 'otp request succeeded', {
      'otp request has requestId': (r) => !!r.json('data.requestId'),
    });
    if (!requestOk) return;

    const requestId = requestRes.json('data.requestId');
    const verifyRes = http.post(
      `${BASE_URL}/api/user/otp/verify`,
      JSON.stringify({ requestId, code: TEST_OTP_CODE, deviceId }),
      { headers: JSON_HEADERS, tags: { name: 'otp_verify' } },
    );
    const verifyOk = record(verifyRes, otpVerifyDuration, 'otp verify succeeded', {
      'otp verify has refreshToken': (r) => !!r.json('data.refreshToken'),
    });
    if (verifyOk) {
      refreshToken = verifyRes.json('data.refreshToken');
    }
  });

  return refreshToken;
}

function readProfileAndInfo(refreshToken) {
  group('profile_and_info', () => {
    const profileRes = http.get(`${BASE_URL}/api/user/verify-profile`, {
      headers: authHeaders(refreshToken),
      tags: { name: 'profile_get' },
    });
    recordProfileVerification(profileRes);

    const infoRes = http.get(`${BASE_URL}/api/user/info`, {
      headers: authHeaders(refreshToken),
      tags: { name: 'info_get' },
    });
    record(infoRes, profileDuration, 'info get succeeded');
  });
}

function vehicleCrud(refreshToken) {
  group('vehicle_crud', () => {
    const headers = authHeaders(refreshToken);

    const createRes = http.post(
      `${BASE_URL}/api/user/vehicles`,
      JSON.stringify({
        carBrand: 'Toyota',
        carModel: 'Camry',
        carModelYear: '2020',
        fuelType: 'petrol',
        licensePlate: `LT-${__VU}-${__ITER}`,
      }),
      { headers, tags: { name: 'vehicle_create' } },
    );
    const createOk = record(createRes, vehicleDuration, 'vehicle create succeeded', {
      'vehicle create returns id': (r) => !!r.json('data.vehicle.id'),
    });
    if (!createOk) return;
    const vehicleId = createRes.json('data.vehicle.id');

    const listRes = http.get(`${BASE_URL}/api/user/vehicles`, {
      headers,
      tags: { name: 'vehicle_list' },
    });
    record(listRes, vehicleDuration, 'vehicle list succeeded');

    const getRes = http.get(`${BASE_URL}/api/user/vehicles/${vehicleId}`, {
      headers,
      tags: { name: 'vehicle_get' },
    });
    record(getRes, vehicleDuration, 'vehicle get succeeded');

    const updateRes = http.patch(
      `${BASE_URL}/api/user/vehicles/${vehicleId}`,
      JSON.stringify({ carModelYear: '2021' }),
      { headers, tags: { name: 'vehicle_update' } },
    );
    record(updateRes, vehicleDuration, 'vehicle update succeeded');

    const deleteRes = http.del(`${BASE_URL}/api/user/vehicles/${vehicleId}`, null, {
      headers,
      tags: { name: 'vehicle_delete' },
    });
    record(deleteRes, vehicleDuration, 'vehicle delete succeeded', {
      'vehicle delete returns 204': (r) => r.status === 204,
    });
  });
}

function refreshAndLogout(refreshToken) {
  let activeToken = refreshToken;

  if (!SKIP_REFRESH) {
    group('token_refresh', () => {
      const refreshRes = http.post(`${BASE_URL}/api/user/token/refresh`, null, {
        headers: authHeaders(refreshToken),
        tags: { name: 'token_refresh' },
      });
      const ok = record(refreshRes, refreshDuration, 'token refresh succeeded', {
        'refresh returns new refreshToken': (r) => !!r.json('data.refreshToken'),
      });
      if (ok) {
        activeToken = refreshRes.json('data.refreshToken');
      }
    });
  }

  if (!SKIP_LOGOUT) {
    group('logout', () => {
      const logoutRes = http.post(`${BASE_URL}/api/user/logout`, null, {
        headers: authHeaders(activeToken),
        tags: { name: 'logout' },
      });
      record(logoutRes, logoutDuration, 'logout succeeded');
    });
  }
}

// The full journey for one iteration. `phone` should come from the pool
// setup() built so repeated runs log an existing user in rather than
// provisioning a brand-new Authentik identity every iteration.
export function userAuthJourney(phone) {
  const refreshToken = loginWithOtp(phone);
  if (!refreshToken) {
    return;
  }
  readProfileAndInfo(refreshToken);
  vehicleCrud(refreshToken);
  refreshAndLogout(refreshToken);
}
