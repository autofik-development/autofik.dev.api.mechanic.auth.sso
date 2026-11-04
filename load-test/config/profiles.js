// Performance-test profiles shared by every script under load-test/tests.
//
// Select one with -e PROFILE=<name> (defaults to "smoke"). Each profile is a
// k6 executor config plus thresholds appropriate for that kind of run.
// VUS/DURATION/TARGET env vars let you scale a profile without editing code.

const vus = (fallback) => Number(__ENV.VUS || fallback);
const duration = (fallback) => __ENV.DURATION || fallback;
const target = (fallback) => Number(__ENV.TARGET || fallback);

// One VU, a handful of iterations — confirms the flow itself is correct
// before spending time on a bigger run. Run this first, always.
function smoke() {
  const n = vus(1);
  return {
    executor: { executor: 'shared-iterations', vus: n, iterations: n * 3, maxDuration: duration('1m') },
    thresholds: {
      http_req_failed: ['rate<0.01'],
      checks: ['rate>0.99'],
    },
  };
}

// Steady, expected day-to-day traffic sustained for a few minutes.
function load() {
  return {
    executor: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: target(20) },
        { duration: duration('3m'), target: target(20) },
        { duration: '30s', target: 0 },
      ],
    },
    thresholds: {
      http_req_duration: ['p(95)<800', 'p(99)<1500'],
      http_req_failed: ['rate<0.01'],
      checks: ['rate>0.99'],
    },
  };
}

// Push well past expected capacity to find where the service starts
// degrading or failing outright.
function stress() {
  return {
    executor: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: target(50) },
        { duration: '2m', target: target(150) },
        { duration: duration('3m'), target: target(150) },
        { duration: '1m', target: 0 },
      ],
    },
    thresholds: {
      http_req_duration: ['p(95)<2000'],
      http_req_failed: ['rate<0.05'],
    },
  };
}

// Sudden burst of traffic (e.g. a marketing push or retry storm) then back
// to idle — checks recovery, not just peak throughput.
function spike() {
  return {
    executor: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: target(10) },
        { duration: '20s', target: target(200) },
        { duration: duration('1m'), target: target(200) },
        { duration: '20s', target: target(10) },
        { duration: '20s', target: 0 },
      ],
    },
    thresholds: {
      http_req_duration: ['p(95)<2500'],
      http_req_failed: ['rate<0.1'],
    },
  };
}

// Moderate load held for a long time — surfaces leaks, connection-pool
// exhaustion, or slow degradation that short runs never see.
function soak() {
  return {
    executor: { executor: 'constant-vus', vus: vus(15), duration: duration('30m') },
    thresholds: {
      http_req_duration: ['p(95)<1000'],
      http_req_failed: ['rate<0.01'],
      checks: ['rate>0.99'],
    },
  };
}

const PROFILES = { smoke, load, stress, spike, soak };

export function resolveProfile(name = __ENV.PROFILE || 'smoke') {
  const builder = PROFILES[name];
  if (!builder) {
    throw new Error(
      `Unknown PROFILE "${name}". Valid options: ${Object.keys(PROFILES).join(', ')}`,
    );
  }
  return { name, ...builder() };
}

// Scales an executor config down to `fraction` of its VUs/target/iterations,
// so two flows (e.g. user + mechanic) can share one profile's total load
// instead of each running it in full. Rounds down but never below 1.
export function scaleExecutor(executorConfig, fraction) {
  const scale = (n) => Math.max(1, Math.round(n * fraction));
  const scaled = { ...executorConfig };
  if (typeof scaled.vus === 'number') scaled.vus = scale(scaled.vus);
  if (typeof scaled.iterations === 'number') scaled.iterations = scale(scaled.iterations);
  if (Array.isArray(scaled.stages)) {
    scaled.stages = scaled.stages.map((stage) => ({ ...stage, target: scale(stage.target) }));
  }
  return scaled;
}
