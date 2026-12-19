import { createHash } from 'crypto';
import { decodeJwt } from 'jose';
import { UUID_RE } from './errorsUtiles';

// In-process cache of successful responses from the token/profile checks the
// gateway, billing and the app call over and over: GET /verify-profile,
// /info, /verify-billing/token and /verify-billing/profile. Each call
// otherwise waits on Redis and several Postgres round trips; a repeat call
// answered from here costs a hash and a Map lookup.
//
// The price is freshness, accepted on purpose: every pod keeps its own copy,
// so after a logout, token refresh, profile, skill, location or KYC change,
// or a new rating, another pod can keep answering 200 with the old response
// for up to the TTL. The pod that handled the change drops that mechanic's
// copies at once (see verifyCacheMiddleware). Only 200 responses are stored,
// so a rejection (bad token, incomplete profile, wrong service code) is never
// replayed.

export const VERIFY_CACHE_ENDPOINTS = [
  'verify-profile',
  'info',
  'verify-billing-token',
  'verify-billing-profile',
] as const;
export type VerifyCacheEndpoint = (typeof VERIFY_CACHE_ENDPOINTS)[number];

const DEFAULT_TTL_SECONDS = 5;
// Bounds memory: a response is ~0.3-2 KB, so the default is at most ~20 MB per pod.
export const VERIFY_CACHE_DEFAULT_MAX_ENTRIES = 10_000;

interface CachedResponse {
  body: unknown;
  userId: string;
  expiresAt: number;
}

const entries = new Map<string, CachedResponse>();

// Bumped by every invalidation. A response is stored only if no invalidation
// happened while it was being built, so a write that lands mid-request cannot
// leave the pre-write response cached.
let epoch = 0;

// VERIFY_CACHE_TTL_SECONDS; 0 turns the cache off.
export function verifyCacheTtlMs(): number {
  const raw = process.env.VERIFY_CACHE_TTL_SECONDS;
  const seconds = raw === undefined || raw.trim() === '' ? DEFAULT_TTL_SECONDS : Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

// VERIFY_CACHE_MAX_ENTRIES; a missing, blank or unusable value keeps the
// default. To turn the cache off, use VERIFY_CACHE_TTL_SECONDS=0 instead.
export function verifyCacheMaxEntries(): number {
  const max = Math.floor(Number(process.env.VERIFY_CACHE_MAX_ENTRIES?.trim() || NaN));
  return Number.isFinite(max) && max > 0 ? max : VERIFY_CACHE_DEFAULT_MAX_ENTRIES;
}

// VERIFY_CACHE_ENDPOINTS, a comma-separated list of the endpoints to cache
// (e.g. "verify-profile,info" keeps billing uncached). Missing or
// blank means all of them. Parsed once per distinct value, since it is read on
// every request; unknown names are ignored with one warning, so a typo turns
// caching off for that name rather than failing requests.
let parsedEndpoints: { raw: string | undefined; enabled: ReadonlySet<string> } | undefined;

export function verifyCacheEnabledFor(endpoint: VerifyCacheEndpoint): boolean {
  const raw = process.env.VERIFY_CACHE_ENDPOINTS;
  if (!parsedEndpoints || parsedEndpoints.raw !== raw) {
    parsedEndpoints = { raw, enabled: parseEndpoints(raw) };
  }
  return parsedEndpoints.enabled.has(endpoint);
}

function parseEndpoints(raw: string | undefined): ReadonlySet<string> {
  const names = (raw ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  if (!names.length) return new Set(VERIFY_CACHE_ENDPOINTS);

  const known = new Set<string>(VERIFY_CACHE_ENDPOINTS);
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length) {
    console.warn('[verifyCache] ignoring unknown VERIFY_CACHE_ENDPOINTS entries:', unknown, {
      known: VERIFY_CACHE_ENDPOINTS,
    });
  }
  return new Set(names.filter((name) => known.has(name)));
}

// The token is hashed so raw bearer tokens are never held as Map keys. The
// endpoint and lang contain no '|' and the hash has a fixed length, so the
// key is unambiguous whatever the service code holds.
export function verifyCacheKey(
  endpoint: VerifyCacheEndpoint,
  token: string,
  lang: string,
  serviceCode: string,
): string {
  const tokenHash = createHash('sha256').update(token).digest('base64url');
  return `${endpoint}|${tokenHash}|${lang}|${serviceCode}`;
}

export function verifyCacheEpoch(): number {
  return epoch;
}

// A cached answer must never outlive the token it was issued for. Session
// UUIDs carry no expiry of their own, so only the TTL bounds them.
function tokenExpiryMs(token: string): number {
  if (UUID_RE.test(token)) return Infinity;
  try {
    const { exp } = decodeJwt(token);
    return typeof exp === 'number' ? exp * 1000 : Infinity;
  } catch {
    return Infinity;
  }
}

export function getCachedVerify(key: string): { body: unknown; userId: string } | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    entries.delete(key);
    return undefined;
  }
  return entry;
}

export function cacheVerify(
  key: string,
  token: string,
  userId: string,
  body: unknown,
  startedEpoch: number,
): void {
  const ttl = verifyCacheTtlMs();
  if (!ttl || startedEpoch !== epoch) return;

  const now = Date.now();
  const expiresAt = Math.min(now + ttl, tokenExpiryMs(token));
  if (expiresAt <= now) return;

  // Re-inserting moves the key to the end, keeping the Map in insertion order.
  entries.delete(key);
  entries.set(key, { body, userId, expiresAt });

  // Entries share one TTL, so the oldest come first: drop expired ones and,
  // when over the cap, the oldest live ones.
  const maxEntries = verifyCacheMaxEntries();
  for (const [k, e] of entries) {
    if (entries.size <= maxEntries && e.expiresAt > now) break;
    entries.delete(k);
  }
}

// Drops one mechanic's cached responses (every endpoint, token, service code
// and language), or every cached response when no mechanic is given.
export function invalidateVerifyCache(userId?: string): void {
  epoch++;
  if (userId === undefined) {
    entries.clear();
    return;
  }
  for (const [k, e] of entries) {
    if (e.userId === userId) entries.delete(k);
  }
}

export function verifyCacheSize(): number {
  return entries.size;
}
