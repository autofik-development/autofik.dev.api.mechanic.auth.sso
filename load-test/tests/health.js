// Lightest-weight check: does the service answer /health under load, with no
// auth/DB-write flow involved. Good first thing to run against a new
// environment, and safe to run at any profile since it never touches
// Authentik or creates data.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL } from '../lib/http.js';
import { resolveProfile } from '../config/profiles.js';

const profile = resolveProfile();

export const options = {
  scenarios: { health: profile.executor },
  thresholds: profile.thresholds,
};

export default function () {
  const res = http.get(`${BASE_URL}/health`, { tags: { name: 'health' } });
  check(res, {
    'health status is 200 or 503': (r) => r.status === 200 || r.status === 503,
    'health body has status field': (r) => !!r.json('status'),
  });
}
