// Load-tests the /api/user flow only: OTP login, profile verification/info, vehicle CRUD,
// session refresh, logout. See load-test/README.md for prerequisites
// (TELEGRAM_GATEWAY_TEST=true, a reachable Authentik/Postgres/Redis/S3).
//
//   k6 run -e PROFILE=load load-test/tests/user-auth-journey.js
import { sleep } from 'k6';
import { resolveProfile } from '../config/profiles.js';
import { userAuthJourney, provisionAccount } from '../flows/userFlow.js';
import { poolPhone } from '../lib/identity.js';

const profile = resolveProfile();
const POOL_SIZE = Number(__ENV.POOL_SIZE || 20);
const THINK_TIME = Number(__ENV.THINK_TIME || 1);

export const options = {
  scenarios: { user_journey: profile.executor },
  thresholds: profile.thresholds,
};

// Runs once before load starts: provisions a fixed pool of real user
// accounts (bounded by POOL_SIZE) so the timed run logs existing users in
// instead of creating a fresh Authentik identity on every iteration.
export function setup() {
  const phones = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const phone = poolPhone(i);
    provisionAccount(phone);
    phones.push(phone);
  }
  return { phones };
}

export default function (data) {
  const phone = data.phones[Math.floor(Math.random() * data.phones.length)];
  userAuthJourney(phone);
  sleep(THINK_TIME);
}
