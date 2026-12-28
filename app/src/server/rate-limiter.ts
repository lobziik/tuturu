/**
 * Token bucket rate limiter. Allows short bursts, bounds the sustained rate.
 *
 * @module server/rate-limiter
 */

/** Token bucket parameters */
interface RateLimit {
  /** Bucket size: how many messages may arrive at once */
  readonly burst: number;
  /** Refill rate: how many messages per second are allowed in the long run */
  readonly perSecond: number;
}

/** Rate limiter for a single source of messages */
export interface RateLimiter {
  /** Take one token. Returns false when the limit is exceeded. */
  tryTake(): boolean;
}

/**
 * Create a token bucket that starts full.
 *
 * @param limit - Bucket size and refill rate, both must be positive
 * @param now - Monotonic clock in milliseconds (injectable for tests)
 * @throws RangeError if the limit could never let a message through
 */
export function createRateLimiter(
  limit: RateLimit,
  now: () => number = () => performance.now(),
): RateLimiter {
  const { burst, perSecond } = limit;
  // Phrased positively so that NaN, which fails every comparison, is rejected too
  const isUsable = burst >= 1 && perSecond > 0;
  if (!isUsable) {
    throw new RangeError(
      `[RATE] Invalid limit: burst=${burst} (must be >= 1), perSecond=${perSecond} (must be > 0)`,
    );
  }

  let tokens = burst;
  let updatedAt = now();

  function tryTake(): boolean {
    const current = now();
    tokens = Math.min(burst, tokens + ((current - updatedAt) / 1000) * perSecond);
    updatedAt = current;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  }

  return { tryTake };
}
