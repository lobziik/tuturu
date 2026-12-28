/**
 * Tests for the token bucket rate limiter.
 *
 * @module server/rate-limiter.test
 */

import { describe, test, expect } from 'bun:test';
import { createRateLimiter } from './rate-limiter';

/** Take `count` tokens and return how many were granted */
function take(limiter: { tryTake(): boolean }, count: number): number {
  let granted = 0;
  for (let i = 0; i < count; i++) if (limiter.tryTake()) granted++;
  return granted;
}

describe('createRateLimiter', () => {
  test('allows the burst, then rejects', () => {
    const limiter = createRateLimiter({ burst: 3, perSecond: 1 }, () => 0);
    expect(take(limiter, 5)).toBe(3);
  });

  test('refills at the configured rate', () => {
    let time = 0;
    const limiter = createRateLimiter({ burst: 4, perSecond: 2 }, () => time);
    take(limiter, 4);
    time = 499;
    expect(limiter.tryTake()).toBe(false);
    time = 1500;
    expect(take(limiter, 10)).toBe(3);
  });

  test('never accumulates more than the burst', () => {
    let time = 0;
    const limiter = createRateLimiter({ burst: 2, perSecond: 10 }, () => time);
    time = 60_000;
    expect(take(limiter, 10)).toBe(2);
  });

  test.each([
    { burst: 0, perSecond: 1 },
    { burst: 1, perSecond: 0 },
    { burst: Number.NaN, perSecond: 1 },
  ])('throws on an unusable limit %p', (limit) => {
    expect(() => createRateLimiter(limit)).toThrow(RangeError);
  });
});
