// Per-iteration test identities. Every call must be unique across VUs and
// iterations — the API creates a brand-new mechanic on first OTP verify for a
// phone number it hasn't seen, so a collision would make two VUs race over
// the same account instead of exercising independent journeys.

// +855 (Cambodia) followed by 9 digits, mirroring test/integration's
// randomPhone() helper so it exercises the same validation path.
export function randomPhone() {
  const vu = String(__VU).padStart(3, '0');
  const iter = String(__ITER).padStart(4, '0');
  const rand = String(Math.floor(Math.random() * 100)).padStart(2, '0');
  return `+855${vu}${iter}${rand}`;
}

export function randomDeviceId() {
  return `k6-device-${__VU}-${__ITER}-${Math.floor(Math.random() * 1e6)}`;
}

// Deterministic phone for a fixed-size mechanic pool built once in setup() and
// reused by every VU/iteration during the run. Reusing accounts keeps
// sustained/stress/soak runs from provisioning a fresh Authentik identity on
// every single iteration — see load-test/README.md.
export function poolPhone(index, prefix = '9') {
  return `+855${prefix}${String(index).padStart(6, '0')}`;
}
