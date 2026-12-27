const crypto = require('crypto');

const MS_PER_MINUTE = 60 * 1000;
const MIN_TTL_MS = 60 * 1000;

const DEFAULT_RATE_LIMIT_CONFIG = Object.freeze({
  keyPrefix: 'rl',
  ipCapacity: 10,
  ipLeakPerMinute: 10,
  accountCapacity: 5,
  accountLeakPerMinute: 5,
});

/**
 * Atomic multi-bucket Leaky Bucket Lua script executed inside Redis.
 *
 * Evaluates ALL provided buckets before modifying ANY bucket's filled level:
 * - If every bucket has room (`level + requested <= capacity`), ALL buckets
 *   are incremented together in one atomic step.
 * - If ANY bucket would overflow, NO bucket consumes capacity — preventing
 *   partial consumption (e.g., charging the IP bucket when the account bucket
 *   rejects the request).
 *
 * Keys and ARGV layout (supports 1 or N buckets):
 *   KEYS[i] = bucket hash key
 *   ARGV[1] = now_ms (epoch milliseconds)
 *   ARGV[2] = requested weight per bucket (usually 1)
 *   For bucket i (1-indexed), starting at base = 2 + (i - 1) * 3:
 *     ARGV[base + 1] = capacity
 *     ARGV[base + 2] = leak_per_minute
 *     ARGV[base + 3] = ttl_ms
 *
 * Returns:
 *   { allowed (1|0), blockingIndex (0 if allowed, else 1..N), retryAfterMs, remaining1, remaining2, ... }
 */
const MULTI_LEAKY_BUCKET_LUA = `
local now_ms = tonumber(ARGV[1])
local requested = tonumber(ARGV[2])
local num_keys = #KEYS

local levels = {}
local capacities = {}
local leak_rates_per_ms = {}
local ttls = {}

local allowed = 1
local blocking_index = 0
local max_retry_after_ms = 0

for i = 1, num_keys do
  local base = 2 + (i - 1) * 3
  local capacity = tonumber(ARGV[base + 1])
  local leak_per_minute = tonumber(ARGV[base + 2])
  local leak_rate_per_ms = leak_per_minute / 60000
  local ttl_ms = tonumber(ARGV[base + 3])

  capacities[i] = capacity
  leak_rates_per_ms[i] = leak_rate_per_ms
  ttls[i] = ttl_ms

  local data = redis.call('HMGET', KEYS[i], 'level', 'last_leak_ms')
  local level = tonumber(data[1])
  local last_leak_ms = tonumber(data[2])

  -- Handles missing keys, expired keys, and stale/old hash formats (e.g. token bucket fields).
  if level == nil or last_leak_ms == nil or level < 0 then
    level = 0
    last_leak_ms = now_ms
  end

  local elapsed_ms = math.max(0, now_ms - last_leak_ms)
  level = math.max(0, level - (elapsed_ms * leak_rate_per_ms))
  levels[i] = level

  if (level + requested) > capacity then
    allowed = 0
    local overflow = (level + requested) - capacity
    -- Use exact leak_per_minute and small epsilon to prevent IEEE-754 +1s off-by-one rounding.
    local retry_ms = math.max(1, math.ceil((overflow * 60000 / leak_per_minute) - 1e-9))
    if retry_ms > max_retry_after_ms then
      max_retry_after_ms = retry_ms
      blocking_index = i
    end
  end
end

local response = { allowed, blocking_index, max_retry_after_ms }

for i = 1, num_keys do
  local final_level = levels[i]
  if allowed == 1 then
    final_level = final_level + requested
  end

  redis.call(
    'HSET',
    KEYS[i],
    'level', string.format('%.6f', final_level),
    'last_leak_ms', tostring(now_ms)
  )
  redis.call('PEXPIRE', KEYS[i], ttls[i])

  local remaining = math.max(0, math.floor(capacities[i] - final_level))
  response[3 + i] = remaining
end

return response
`;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function resolveDefaultFailMode(env = process.env) {
  if (env.RATE_LIMIT_FAIL_MODE === 'open' || env.RATE_LIMIT_FAIL_MODE === 'closed') {
    return env.RATE_LIMIT_FAIL_MODE;
  }
  // Explicit security policy: fail closed in production, fail open in dev/test.
  return env.NODE_ENV === 'production' ? 'closed' : 'open';
}

function parseTrustProxy(value) {
  if (value === undefined || value === null || value === '' || value === 'false') {
    return false;
  }
  if (value === 'true') {
    return true;
  }
  if (/^\d+$/.test(value)) {
    return Number.parseInt(value, 10);
  }
  return value;
}

function hashIdentifier(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeEmailForKey(email) {
  return email.trim().toLowerCase();
}

function calculateTtlMs(capacity, leakRatePerMs) {
  const fullDrainMs = capacity / leakRatePerMs;
  return Math.max(MIN_TTL_MS, Math.ceil(fullDrainMs * 2));
}

function loadRateLimitConfigFromEnv(env = process.env) {
  return {
    keyPrefix: env.RATE_LIMIT_KEY_PREFIX || DEFAULT_RATE_LIMIT_CONFIG.keyPrefix,
    ipCapacity: parsePositiveInt(
      env.RATE_LIMIT_IP_CAPACITY,
      DEFAULT_RATE_LIMIT_CONFIG.ipCapacity
    ),
    ipLeakPerMinute: parsePositiveInt(
      env.RATE_LIMIT_IP_LEAK_PER_MINUTE,
      DEFAULT_RATE_LIMIT_CONFIG.ipLeakPerMinute
    ),
    accountCapacity: parsePositiveInt(
      env.RATE_LIMIT_ACCOUNT_CAPACITY,
      DEFAULT_RATE_LIMIT_CONFIG.accountCapacity
    ),
    accountLeakPerMinute: parsePositiveInt(
      env.RATE_LIMIT_ACCOUNT_LEAK_PER_MINUTE,
      DEFAULT_RATE_LIMIT_CONFIG.accountLeakPerMinute
    ),
    failMode: resolveDefaultFailMode(env),
  };
}

function validateBucketSpec(spec) {
  if (!spec || !spec.scope) {
    throw new Error('Bucket scope is required');
  }
  if (!Number.isFinite(spec.capacity) || spec.capacity <= 0) {
    throw new Error(`Bucket "${spec.scope}" capacity must be a positive number`);
  }
  if (!Number.isFinite(spec.leakPerMinute) || spec.leakPerMinute <= 0) {
    throw new Error(`Bucket "${spec.scope}" leakPerMinute must be a positive number`);
  }
  if (typeof spec.keyGenerator !== 'function') {
    throw new Error(`Bucket "${spec.scope}" keyGenerator must be a function`);
  }
}

/**
 * Creates a Redis-backed middleware that atomically evaluates one or more
 * independent leaky-bucket rules in a single Lua EVAL call.
 */
function createRedisLeakyBucketLimiter({
  getRedisClient,
  buckets,
  failMode = resolveDefaultFailMode(),
  weightPerRequest = 1,
}) {
  if (typeof getRedisClient !== 'function') {
    throw new Error('getRedisClient function is required');
  }
  if (!Array.isArray(buckets) || buckets.length === 0) {
    throw new Error('At least one bucket rule is required');
  }
  if (failMode !== 'open' && failMode !== 'closed') {
    throw new Error('Rate limiter failMode must be either "open" or "closed"');
  }

  const normalizedBuckets = buckets.map((spec) => {
    validateBucketSpec(spec);
    const leakRatePerMs = spec.leakPerMinute / MS_PER_MINUTE;
    return {
      ...spec,
      leakRatePerMs,
      ttlMs: calculateTtlMs(spec.capacity, leakRatePerMs),
    };
  });

  async function middleware(req, res, next) {
    const active = [];

    for (const bucket of normalizedBuckets) {
      const key = bucket.keyGenerator(req);
      if (key) {
        active.push({ bucket, key });
      }
    }

    if (active.length === 0) {
      return next();
    }

    const keys = active.map((entry) => entry.key);
    const nowMs = Date.now();
    const args = [String(nowMs), String(weightPerRequest)];

    for (const { bucket } of active) {
      args.push(String(bucket.capacity), String(bucket.leakPerMinute), String(bucket.ttlMs));
    }

    try {
      const client = getRedisClient();
      const result = await client.eval(MULTI_LEAKY_BUCKET_LUA, keys.length, ...keys, ...args);

      const allowed = Number(result[0]) === 1;
      const blockingIndex = Number(result[1]);
      const retryAfterMs = Math.max(0, Number(result[2]));

      // Report the blocking bucket on 429, otherwise the most constrained (lowest remaining) bucket.
      let reportIdx = 0;
      if (!allowed && blockingIndex >= 1 && blockingIndex <= active.length) {
        reportIdx = blockingIndex - 1;
      } else {
        let minRemaining = Number.POSITIVE_INFINITY;
        for (let i = 0; i < active.length; i += 1) {
          const rem = Math.max(0, Number(result[3 + i]));
          if (rem < minRemaining) {
            minRemaining = rem;
            reportIdx = i;
          }
        }
      }

      const reportedBucket = active[reportIdx].bucket;
      const reportedRemaining = Math.max(0, Number(result[3 + reportIdx]));

      res.set('X-RateLimit-Scope', reportedBucket.scope);
      res.set('X-RateLimit-Limit', String(reportedBucket.capacity));
      res.set('X-RateLimit-Remaining', String(reportedRemaining));

      if (!allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
        res.set('Retry-After', String(retryAfterSeconds));
        return res.status(429).json({
          success: false,
          message: 'Too many requests. Please try again later.',
        });
      }

      return next();
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Redis rate limiter error:', err.message);
      }

      if (failMode === 'closed') {
        return res.status(503).json({
          success: false,
          message: 'Rate limiting service temporarily unavailable',
        });
      }

      return next();
    }
  }

  middleware.config = Object.freeze({
    failMode,
    buckets: normalizedBuckets.map((b) =>
      Object.freeze({
        scope: b.scope,
        capacity: b.capacity,
        leakPerMinute: b.leakPerMinute,
        leakRatePerMs: b.leakRatePerMs,
        ttlMs: b.ttlMs,
      })
    ),
  });

  return middleware;
}

function createAuthRateLimiters({ getRedisClient, config = loadRateLimitConfigFromEnv() }) {
  const {
    keyPrefix,
    ipCapacity,
    ipLeakPerMinute,
    accountCapacity,
    accountLeakPerMinute,
    failMode,
  } = config;

  const ipBucket = {
    scope: 'ip',
    capacity: ipCapacity,
    leakPerMinute: ipLeakPerMinute,
    keyGenerator: (req) => `${keyPrefix}:ip:${req.ip || 'unknown'}`,
  };

  const accountBucket = {
    scope: 'account',
    capacity: accountCapacity,
    leakPerMinute: accountLeakPerMinute,
    // Hash normalized email so plaintext PII is never stored in Redis keys.
    // Runs before DB lookup, so nonexistent emails are rate-limited identically (no user enumeration).
    keyGenerator: (req) => {
      const email = req.body && req.body.email;
      if (typeof email !== 'string') {
        return null;
      }
      const normalized = normalizeEmailForKey(email);
      if (!normalized) {
        return null;
      }
      return `${keyPrefix}:account:login:${hashIdentifier(normalized)}`;
    },
  };

  // Single-bucket limiter for non-login API routes (/register, /users/me, etc.).
  const ipLimiter = createRedisLeakyBucketLimiter({
    getRedisClient,
    buckets: [ipBucket],
    failMode,
  });

  // Joint atomic dual-bucket limiter for POST /api/v1/auth/login.
  const loginLimiter = createRedisLeakyBucketLimiter({
    getRedisClient,
    buckets: [ipBucket, accountBucket],
    failMode,
  });

  return {
    ipLimiter,
    loginLimiter,
  };
}

module.exports = {
  MULTI_LEAKY_BUCKET_LUA,
  DEFAULT_RATE_LIMIT_CONFIG,
  MS_PER_MINUTE,
  MIN_TTL_MS,
  calculateTtlMs,
  resolveDefaultFailMode,
  parseTrustProxy,
  hashIdentifier,
  normalizeEmailForKey,
  loadRateLimitConfigFromEnv,
  createRedisLeakyBucketLimiter,
  createAuthRateLimiters,
};
