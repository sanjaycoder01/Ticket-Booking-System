const crypto = require('crypto');

const MS_PER_MINUTE = 60 * 1000;
const MIN_TTL_MS = 60 * 1000;

const DEFAULT_RATE_LIMIT_CONFIG = Object.freeze({
  keyPrefix: 'rl',
  ipCapacity: 10,
  ipLeakPerMinute: 10,
  accountCapacity: 5,
  accountLeakPerMinute: 5,
  failMode: 'open',
});

/**
 * Atomic Leaky Bucket Lua script executed inside Redis.
 *
 * How it works:
 * - Bucket starts empty (`level = 0`) and fills by +1 per accepted request.
 * - Requests continuously drain ("leak") at `leak_rate_per_ms`.
 * - If `level + requested > capacity`, the bucket overflows and the request is rejected (429).
 *
 * Because Redis runs Lua scripts atomically on its single-threaded command loop,
 * concurrent requests across multiple Identity Service instances cannot race on the
 * same bucket.
 *
 * KEYS[1]: Bucket hash key
 * ARGV[1]: Bucket capacity (max queued/accepted level)
 * ARGV[2]: Leak rate (requests drained per millisecond)
 * ARGV[3]: Current timestamp (epoch ms)
 * ARGV[4]: Incoming request weight (usually 1)
 * ARGV[5]: Key TTL in milliseconds (automatic cleanup of idle buckets)
 *
 * Returns: { allowed (1|0), remainingCapacity (int), retryAfterMs (int) }
 */
const LEAKY_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local leak_rate_per_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])
local ttl_ms = tonumber(ARGV[5])

local data = redis.call('HMGET', key, 'level', 'last_leak_ms')
local level = tonumber(data[1])
local last_leak_ms = tonumber(data[2])

if level == nil or last_leak_ms == nil then
  level = 0
  last_leak_ms = now_ms
end

local elapsed_ms = math.max(0, now_ms - last_leak_ms)
local leaked = elapsed_ms * leak_rate_per_ms
level = math.max(0, level - leaked)
last_leak_ms = now_ms

local allowed = 0
local retry_after_ms = 0

if (level + requested) <= capacity then
  level = level + requested
  allowed = 1
else
  local overflow = (level + requested) - capacity
  retry_after_ms = math.ceil(overflow / leak_rate_per_ms)
end

redis.call(
  'HSET',
  key,
  'level', string.format('%.6f', level),
  'last_leak_ms', tostring(last_leak_ms)
)
redis.call('PEXPIRE', key, ttl_ms)

local remaining = math.max(0, math.floor(capacity - level))
return { allowed, remaining, retry_after_ms }
`;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function normalizeFailMode(value) {
  if (value === 'closed') {
    return 'closed';
  }
  return 'open';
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
    failMode: normalizeFailMode(env.RATE_LIMIT_FAIL_MODE),
  };
}

function createRedisLeakyBucketLimiter({
  getRedisClient,
  scope,
  capacity,
  leakPerMinute,
  keyGenerator,
  skip = () => false,
  failMode = DEFAULT_RATE_LIMIT_CONFIG.failMode,
  weightPerRequest = 1,
}) {
  if (typeof getRedisClient !== 'function') {
    throw new Error('getRedisClient function is required');
  }
  if (!scope) {
    throw new Error('Rate limiter scope is required');
  }
  if (!Number.isFinite(capacity) || capacity <= 0) {
    throw new Error('Rate limiter capacity must be a positive number');
  }
  if (!Number.isFinite(leakPerMinute) || leakPerMinute <= 0) {
    throw new Error('Rate limiter leakPerMinute must be a positive number');
  }
  if (failMode !== 'open' && failMode !== 'closed') {
    throw new Error('Rate limiter failMode must be either "open" or "closed"');
  }

  const leakRatePerMs = leakPerMinute / MS_PER_MINUTE;
  const ttlMs = calculateTtlMs(capacity, leakRatePerMs);

  async function middleware(req, res, next) {
    if (skip(req)) {
      return next();
    }

    const key = keyGenerator(req);
    if (!key) {
      return next();
    }

    try {
      const client = getRedisClient();
      const nowMs = Date.now();
      const result = await client.eval(
        LEAKY_BUCKET_LUA,
        1,
        key,
        String(capacity),
        String(leakRatePerMs),
        String(nowMs),
        String(weightPerRequest),
        String(ttlMs)
      );

      const allowed = Number(result[0]) === 1;
      const remaining = Math.max(0, Number(result[1]));
      const retryAfterMs = Math.max(0, Number(result[2]));

      res.set('X-RateLimit-Scope', scope);
      res.set('X-RateLimit-Limit', String(capacity));
      res.set('X-RateLimit-Remaining', String(remaining));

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
        console.error(`Redis rate limiter (${scope}) error:`, err.message);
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
    scope,
    capacity,
    leakPerMinute,
    leakRatePerMs,
    ttlMs,
    failMode,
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

  const ipLimiter = createRedisLeakyBucketLimiter({
    getRedisClient,
    scope: 'ip',
    capacity: ipCapacity,
    leakPerMinute: ipLeakPerMinute,
    failMode,
    keyGenerator: (req) => `${keyPrefix}:ip:${req.ip || 'unknown'}`,
  });

  const loginAccountLimiter = createRedisLeakyBucketLimiter({
    getRedisClient,
    scope: 'account',
    capacity: accountCapacity,
    leakPerMinute: accountLeakPerMinute,
    failMode,
    // Hash normalized email so plaintext PII is never stored in Redis keys.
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
  });

  return {
    ipLimiter,
    loginAccountLimiter,
  };
}

module.exports = {
  LEAKY_BUCKET_LUA,
  DEFAULT_RATE_LIMIT_CONFIG,
  MS_PER_MINUTE,
  MIN_TTL_MS,
  calculateTtlMs,
  hashIdentifier,
  normalizeEmailForKey,
  loadRateLimitConfigFromEnv,
  createRedisLeakyBucketLimiter,
  createAuthRateLimiters,
};
