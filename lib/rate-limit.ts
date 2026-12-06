import {
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_MAX_TRACKED_KEYS,
  RATE_LIMIT_WINDOW_MS,
} from './constants';

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:]{2,45}$/;

export class SlidingWindowRateLimiter {
  private readonly timestamps = new Map<string, number[]>();
  private readonly globalTimestamps: number[] = [];
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxGlobalRequests: number;
  private readonly maxKeys: number;

  constructor(options?: {
    windowMs?: number;
    maxRequests?: number;
    maxGlobalRequests?: number;
    maxKeys?: number;
  }) {
    this.windowMs = options?.windowMs ?? RATE_LIMIT_WINDOW_MS;
    this.maxRequests = options?.maxRequests ?? RATE_LIMIT_MAX_REQUESTS;
    this.maxGlobalRequests =
      options?.maxGlobalRequests ?? Math.max(this.maxRequests * 10, 120);
    this.maxKeys = options?.maxKeys ?? RATE_LIMIT_MAX_TRACKED_KEYS;
  }

  check(key: string, now = Date.now()): RateLimitDecision {
    const normalizedKey = (key || 'anonymous').slice(0, 128);
    const cutoff = now - this.windowMs;

    // 1. Global anti-abuse ceiling protects upstream Gemini API even against spoofed X-Forwarded-For rotation
    while (this.globalTimestamps.length > 0 && this.globalTimestamps[0] <= cutoff) {
      this.globalTimestamps.shift();
    }
    if (this.globalTimestamps.length >= this.maxGlobalRequests) {
      const oldestGlobal = this.globalTimestamps[0] ?? now;
      const retryMs = Math.max(1_000, oldestGlobal + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryMs / 1_000),
      };
    }

    // 2. Per-client sliding window
    const existing = this.timestamps.get(normalizedKey) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(1_000, oldest + this.windowMs - now);
      this.timestamps.set(normalizedKey, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
      };
    }

    active.push(now);
    this.globalTimestamps.push(now);
    this.timestamps.set(normalizedKey, active);
    this.evictIfNeeded(cutoff);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0,
    };
  }

  private evictIfNeeded(cutoff: number): void {
    if (this.timestamps.size <= this.maxKeys) return;
    for (const [k, list] of this.timestamps.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.timestamps.delete(k);
      } else {
        this.timestamps.set(k, fresh);
      }
      if (this.timestamps.size <= this.maxKeys) return;
    }
    const excess = this.timestamps.size - this.maxKeys;
    let removed = 0;
    for (const k of this.timestamps.keys()) {
      this.timestamps.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }

  get trackedKeyCount(): number {
    return this.timestamps.size;
  }

  clear(): void {
    this.timestamps.clear();
    this.globalTimestamps.length = 0;
  }
}

export const apiRateLimiter = new SlidingWindowRateLimiter();

function normalizeIpCandidate(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 64);
  if (IPV4_REGEX.test(trimmed)) {
    const octets = trimmed.split('.').map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return trimmed;
    }
  }
  if (trimmed.includes(':') && IPV6_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return null;
}

export function getClientIdentifier(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const firstValid = normalizeIpCandidate(forwarded.split(',')[0] ?? null);
    if (firstValid) return firstValid;
  }
  const realIp = normalizeIpCandidate(headers.get('x-real-ip'));
  if (realIp) return realIp;
  return 'untrusted-client';
}
