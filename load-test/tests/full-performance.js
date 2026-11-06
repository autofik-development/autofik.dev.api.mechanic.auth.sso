// Main mechanic-only performance test entry point.
//
//   k6 run -e PROFILE=smoke load-test/tests/full-performance.js
//   k6 run -e PROFILE=load  load-test/tests/full-performance.js
import { sleep } from 'k6';
import { resolveProfile } from '../config/profiles.js';
import { mechanicAuthJourney, provisionAccount } from '../flows/mechanicFlow.js';
import { poolPhone } from '../lib/identity.js';

const profile = resolveProfile();
const POOL_SIZE = Number(__ENV.POOL_SIZE || 20);
const THINK_TIME = Number(__ENV.THINK_TIME || 1);

export const options = {
  scenarios: { mechanic_journey: profile.executor },
  thresholds: profile.thresholds,
};

export function setup() {
  const phones = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const phone = poolPhone(i, '8');
    provisionAccount(phone);
    phones.push(phone);
  }
  return { phones };
}

export default function (data) {
  const phone = data.phones[Math.floor(Math.random() * data.phones.length)];
  mechanicAuthJourney(phone);
  sleep(THINK_TIME);
}
