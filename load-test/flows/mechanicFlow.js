// Full /api/mechanic journey: OTP login -> profile verification/info -> skill-service ->
// location -> session refresh -> logout. Same TELEGRAM_GATEWAY_TEST=true
// requirement and Authentik dependency as flows/userFlow.js — see there for
// details.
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
    'mechanic profile verification response is valid': (r) =>
      (r.status >= 200 && r.status < 300) ||
      (r.status === 401 && r.json('message') === 'profile not complete'),
  });
  journeyErrors.add(!ok);
  return ok;
}

// Bootstraps a phone number into a real mechanic account. Used by setup()
// to build the reusable account pool — not on the hot path.
export function provisionAccount(phone) {
  const deviceId = `seed-mechanic-${phone}`;
  const requestRes = http.post(
    `${BASE_URL}/api/mechanic/otp/request`,
    JSON.stringify({ phone }),
    { headers: JSON_HEADERS, tags: { name: 'setup_mechanic_otp_request' } },
  );
  if (requestRes.status !== 200) {
    throw new Error(
      `setup: mechanic otp/request failed for ${phone}: ${requestRes.status} ${requestRes.body}`,
    );
  }
  const requestId = requestRes.json('data.requestId');

  const verifyRes = http.post(
    `${BASE_URL}/api/mechanic/otp/verify`,
    JSON.stringify({ requestId, code: TEST_OTP_CODE, deviceId }),
    { headers: JSON_HEADERS, tags: { name: 'setup_mechanic_otp_verify' } },
  );
  if (verifyRes.status !== 200) {
    throw new Error(
      `setup: mechanic otp/verify failed for ${phone}: ${verifyRes.status} ${verifyRes.body}`,
    );
  }
  return phone;
}

function loginWithOtp(phone) {
  let refreshToken;

  group('mechanic_otp_login', () => {
    const deviceId = randomDeviceId();

    const requestRes = http.post(
      `${BASE_URL}/api/mechanic/otp/request`,
      JSON.stringify({ phone }),
      { headers: JSON_HEADERS, tags: { name: 'mechanic_otp_request' } },
    );
    const requestOk = record(requestRes, otpRequestDuration, 'mechanic otp request succeeded', {
      'mechanic otp request has requestId': (r) => !!r.json('data.requestId'),
    });
    if (!requestOk) return;

    const requestId = requestRes.json('data.requestId');
    const verifyRes = http.post(
      `${BASE_URL}/api/mechanic/otp/verify`,
      JSON.stringify({ requestId, code: TEST_OTP_CODE, deviceId }),
      { headers: JSON_HEADERS, tags: { name: 'mechanic_otp_verify' } },
    );
    const verifyOk = record(verifyRes, otpVerifyDuration, 'mechanic otp verify succeeded', {
      'mechanic otp verify has refreshToken': (r) => !!r.json('data.refreshToken'),
    });
    if (verifyOk) {
      refreshToken = verifyRes.json('data.refreshToken');
    }
  });

  return refreshToken;
}

function readProfileAndInfo(refreshToken) {
  group('mechanic_profile_and_info', () => {
    const profileRes = http.get(`${BASE_URL}/api/mechanic/verify-profile`, {
      headers: authHeaders(refreshToken),
      tags: { name: 'mechanic_profile_get' },
    });
    recordProfileVerification(profileRes);

    const infoRes = http.get(`${BASE_URL}/api/mechanic/info`, {
      headers: authHeaders(refreshToken),
      tags: { name: 'mechanic_info_get' },
    });
    record(infoRes, profileDuration, 'mechanic info get succeeded');
  });
}

function updateSkillAndLocation(refreshToken) {
  group('mechanic_skill_and_location', () => {
    const headers = authHeaders(refreshToken);

    const skillRes = http.put(
      `${BASE_URL}/api/mechanic/skill-service`,
      JSON.stringify({
        skill_tag: ['engine', 'brakes'],
        vehicle_specializations: ['sedan', 'suv'],
        service_radius_km: 15,
      }),
      { headers, tags: { name: 'mechanic_skill_service_update' } },
    );
    record(skillRes, vehicleDuration, 'mechanic skill-service update succeeded');

    const locationRes = http.put(
      `${BASE_URL}/api/mechanic/location`,
      JSON.stringify({ latitude: 11.5564, longitude: 104.9282, address: 'Phnom Penh' }),
      { headers, tags: { name: 'mechanic_location_update' } },
    );
    record(locationRes, vehicleDuration, 'mechanic location update succeeded');
  });
}

function refreshAndLogout(refreshToken) {
  let activeToken = refreshToken;

  if (!SKIP_REFRESH) {
    group('mechanic_token_refresh', () => {
      const refreshRes = http.post(`${BASE_URL}/api/mechanic/token/refresh`, null, {
        headers: authHeaders(refreshToken),
        tags: { name: 'mechanic_token_refresh' },
      });
      const ok = record(refreshRes, refreshDuration, 'mechanic token refresh succeeded', {
        'mechanic refresh returns new refreshToken': (r) => !!r.json('data.refreshToken'),
      });
      if (ok) {
        activeToken = refreshRes.json('data.refreshToken');
      }
    });
  }

  if (!SKIP_LOGOUT) {
    group('mechanic_logout', () => {
      const logoutRes = http.post(`${BASE_URL}/api/mechanic/logout`, null, {
        headers: authHeaders(activeToken),
        tags: { name: 'mechanic_logout' },
      });
      record(logoutRes, logoutDuration, 'mechanic logout succeeded');
    });
  }
}

// The full journey for one iteration. `phone` should come from the pool
// setup() built so repeated runs log an existing mechanic in rather than
// provisioning a brand-new Authentik identity every iteration.
export function mechanicAuthJourney(phone) {
  const refreshToken = loginWithOtp(phone);
  if (!refreshToken) {
    return;
  }
  readProfileAndInfo(refreshToken);
  updateSkillAndLocation(refreshToken);
  refreshAndLogout(refreshToken);
}
