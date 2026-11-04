// "Full" performance test: runs the user and mechanic journeys concurrently
// under one profile, split 70/30 (users make up most real traffic). This is
// the main entry point — pick a profile and go:
//
//   k6 run -e PROFILE=smoke  load-test/tests/full-performance.js   # sanity check first
//   k6 run -e PROFILE=load   load-test/tests/full-performance.js   # expected steady traffic
//   k6 run -e PROFILE=stress load-test/tests/full-performance.js   # find the breaking point
//   k6 run -e PROFILE=spike  load-test/tests/full-performance.js   # sudden burst + recovery
//   k6 run -e PROFILE=soak   load-test/tests/full-performance.js   # long steady hold
//
// See load-test/README.md for prerequisites (TELEGRAM_GATEWAY_TEST=true,
// reachable Authentik/Postgres/Redis/S3) and how the account pool works.
import { sleep } from 'k6';
import { resolveProfile, scaleExecutor } from '../config/profiles.js';
import { userAuthJourney, provisionAccount as provisionUser } from '../flows/userFlow.js';
import { mechanicAuthJourney, provisionAccount as provisionMechanic } from '../flows/mechanicFlow.js';
import { poolPhone } from '../lib/identity.js';

const profile = resolveProfile();
const USER_SHARE = Number(__ENV.USER_SHARE || 0.7);
const POOL_SIZE = Number(__ENV.POOL_SIZE || 20);
const THINK_TIME = Number(__ENV.THINK_TIME || 1);

export const options = {
  scenarios: {
    user_journey: { ...scaleExecutor(profile.executor, USER_SHARE), exec: 'runUserJourney' },
    mechanic_journey: {
      ...scaleExecutor(profile.executor, 1 - USER_SHARE),
      exec: 'runMechanicJourney',
    },
  },
  thresholds: profile.thresholds,
};

export function setup() {
  const userPhones = [];
  const mechanicPhones = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    userPhones.push(provisionUser(poolPhone(i, '9')));
    mechanicPhones.push(provisionMechanic(poolPhone(i, '8')));
  }
  return { userPhones, mechanicPhones };
}

export function runUserJourney(data) {
  const phone = data.userPhones[Math.floor(Math.random() * data.userPhones.length)];
  userAuthJourney(phone);
  sleep(THINK_TIME);
}

export function runMechanicJourney(data) {
  const phone = data.mechanicPhones[Math.floor(Math.random() * data.mechanicPhones.length)];
  mechanicAuthJourney(phone);
  sleep(THINK_TIME);
}
