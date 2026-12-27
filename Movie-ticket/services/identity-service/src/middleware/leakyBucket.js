const DEFAULT_CAPACITY = 5;
const DEFAULT_LEAK_RATE_PER_MINUTE = 5;
const MS_PER_MINUTE = 60 * 1000;

/**
 * Creates an in-memory Leaky Bucket rate-limiting middleware.
 *
 * How it works:
 * - Each client key (default: req.ip) gets a bucket with max `capacity` requests.
 * - Requests drain ("leak") continuously at `leakRatePerMinute / 60000` req/ms.
 * - Incoming request adds 1 unit to the bucket; if level + 1 > capacity, it overflows (429).
 *
 * Note: In-memory state works for a single process/learning setup.
 * In multi-instance production deployments, store bucket state in a shared store (e.g., Redis).
 */
function createLeakyBucketLimiter({
  capacity = DEFAULT_CAPACITY,
  leakRatePerMinute = DEFAULT_LEAK_RATE_PER_MINUTE,
  keyGenerator = (req) => req.ip || 'unknown',
} = {}) {
  if (!Number.isFinite(capacity) || capacity <= 0) {
    throw new Error('Leaky bucket capacity must be a positive number');
  }
  if (!Number.isFinite(leakRatePerMinute) || leakRatePerMinute <= 0) {
    throw new Error('Leaky bucket leakRatePerMinute must be a positive number');
  }

  const leakRatePerMs = leakRatePerMinute / MS_PER_MINUTE;
  const buckets = new Map();

  function evaluate(key, now = Date.now()) {
    const existing = buckets.get(key);
    const bucket = existing || { level: 0, lastLeakTime: now };

    const elapsedMs = Math.max(0, now - bucket.lastLeakTime);
    const leaked = elapsedMs * leakRatePerMs;

    bucket.level = Math.max(0, bucket.level - leaked);
    bucket.lastLeakTime = now;

    if (bucket.level + 1 <= capacity) {
      bucket.level += 1;
      buckets.set(key, bucket);

      return {
        allowed: true,
        limit: capacity,
        remaining: Math.max(0, Math.floor(capacity - bucket.level)),
        retryAfterSeconds: 0,
      };
    }

    buckets.set(key, bucket);
    const overflow = bucket.level + 1 - capacity;
    const retryAfterSeconds = Math.ceil(overflow / leakRatePerMs / 1000);

    return {
      allowed: false,
      limit: capacity,
      remaining: 0,
      retryAfterSeconds: Math.max(1, retryAfterSeconds),
    };
  }

  function middleware(req, res, next) {
    const key = keyGenerator(req);
    const result = evaluate(key);

    res.set('X-RateLimit-Limit', String(result.limit));
    res.set('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.set('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        message: 'Too many requests. Please try again later.',
      });
    }

    return next();
  }

  middleware.reset = () => {
    buckets.clear();
  };

  middleware.getBucketCount = () => buckets.size;

  return middleware;
}

module.exports = {
  createLeakyBucketLimiter,
  DEFAULT_CAPACITY,
  DEFAULT_LEAK_RATE_PER_MINUTE,
};
