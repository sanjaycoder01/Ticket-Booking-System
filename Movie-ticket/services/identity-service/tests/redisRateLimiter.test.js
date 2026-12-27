const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-redis-rate-limiter-tests';

const {
  MULTI_LEAKY_BUCKET_LUA,
  calculateTtlMs,
  resolveDefaultFailMode,
  parseTrustProxy,
  hashIdentifier,
  createRedisLeakyBucketLimiter,
  createAuthRateLimiters,
} = require('../src/middleware/redisRateLimiter');
const { User } = require('../src/models/user.model');
const app = require('../src/app');

/**
 * In-memory fake Redis mirroring MULTI_LEAKY_BUCKET_LUA semantics exactly:
 * - Evaluates ALL buckets before incrementing ANY bucket (joint atomicity).
 * - Handles missing, expired, and old/stale hash formats (e.g. token-bucket fields).
 */
function createFakeRedis(getNow = () => Date.now()) {
  const store = new Map();

  const evalFn = jest.fn(async (script, numKeys, ...rest) => {
    expect(script).toBe(MULTI_LEAKY_BUCKET_LUA);
    const keys = rest.slice(0, numKeys);
    const nowMs = Number(rest[numKeys]);
    const requested = Number(rest[numKeys + 1]);

    const levels = [];
    const capacities = [];
    const ttls = [];

    let allowed = 1;
    let blockingIndex = 0;
    let maxRetryAfterMs = 0;

    for (let i = 0; i < numKeys; i += 1) {
      const base = numKeys + 2 + i * 3;
      const capacity = Number(rest[base]);
      const leakPerMinute = Number(rest[base + 1]);
      const leakRatePerMs = leakPerMinute / 60000;
      const ttlMs = Number(rest[base + 2]);

      capacities[i] = capacity;
      ttls[i] = ttlMs;

      const existing = store.get(keys[i]);
      let level;
      let lastLeakMs;

      if (
        !existing ||
        existing.expiresAt <= getNow() ||
        typeof existing.level !== 'number' ||
        typeof existing.lastLeakMs !== 'number' ||
        existing.level < 0
      ) {
        level = 0;
        lastLeakMs = nowMs;
      } else {
        level = existing.level;
        lastLeakMs = existing.lastLeakMs;
      }

      const elapsedMs = Math.max(0, nowMs - lastLeakMs);
      level = Math.max(0, level - elapsedMs * leakRatePerMs);
      levels[i] = level;

      if (level + requested > capacity) {
        allowed = 0;
        const overflow = level + requested - capacity;
        const retryMs = Math.max(1, Math.ceil((overflow * 60000) / leakPerMinute - 1e-9));
        if (retryMs > maxRetryAfterMs) {
          maxRetryAfterMs = retryMs;
          blockingIndex = i + 1;
        }
      }
    }

    const response = [allowed, blockingIndex, maxRetryAfterMs];
    for (let i = 0; i < numKeys; i += 1) {
      const finalLevel = allowed === 1 ? levels[i] + requested : levels[i];
      store.set(keys[i], {
        level: finalLevel,
        lastLeakMs: nowMs,
        ttlMs: ttls[i],
        expiresAt: nowMs + ttls[i],
      });
      response.push(Math.max(0, Math.floor(capacities[i] - finalLevel)));
    }

    return response;
  });

  return {
    eval: evalFn,
    store,
    reset: () => {
      store.clear();
      evalFn.mockClear();
    },
  };
}

function createMockRes() {
  const headers = {};
  const res = {
    headers,
    statusCode: 200,
    body: null,
    set(name, value) {
      headers[name] = value;
      return res;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

describe('Redis Multi-Bucket Leaky Bucket Rate Limiter', () => {
  let now;
  let nowSpy;
  let fakeRedis;

  beforeEach(() => {
    now = 1_700_000_000_000;
    nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    fakeRedis = createFakeRedis(() => now);
    app.locals.redisClient = fakeRedis;

    jest.spyOn(User, 'findOne').mockImplementation(() => ({
      select: async () => null,
    }));
  });

  afterEach(() => {
    nowSpy.mockRestore();
    jest.restoreAllMocks();
  });

  describe('Helpers, security defaults & validation', () => {
    it('calculates TTL as 2x full drain period with 60s minimum', () => {
      expect(calculateTtlMs(5, 5 / 60000)).toBe(120_000);
      expect(calculateTtlMs(10, 10 / 60000)).toBe(120_000);
      expect(calculateTtlMs(1, 10 / 60000)).toBe(60_000);
    });

    it('defaults failMode to closed in production and open in dev/test', () => {
      expect(resolveDefaultFailMode({ NODE_ENV: 'production' })).toBe('closed');
      expect(resolveDefaultFailMode({ NODE_ENV: 'development' })).toBe('open');
      expect(resolveDefaultFailMode({ NODE_ENV: 'test' })).toBe('open');
      expect(resolveDefaultFailMode({ NODE_ENV: 'production', RATE_LIMIT_FAIL_MODE: 'open' })).toBe(
        'open'
      );
      expect(resolveDefaultFailMode({ NODE_ENV: 'development', RATE_LIMIT_FAIL_MODE: 'closed' })).toBe(
        'closed'
      );
    });

    it('parses TRUST_PROXY settings safely', () => {
      expect(parseTrustProxy(undefined)).toBe(false);
      expect(parseTrustProxy('')).toBe(false);
      expect(parseTrustProxy('false')).toBe(false);
      expect(parseTrustProxy('true')).toBe(true);
      expect(parseTrustProxy('1')).toBe(1);
      expect(parseTrustProxy('loopback')).toBe('loopback');
    });

    it('rejects invalid limiter configuration', () => {
      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          buckets: [],
        })
      ).toThrow(/at least one/i);

      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          buckets: [{ scope: 'ip', capacity: 0, leakPerMinute: 5, keyGenerator: () => 'k' }],
        })
      ).toThrow(/capacity/i);

      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          buckets: [{ scope: 'ip', capacity: 5, leakPerMinute: -1, keyGenerator: () => 'k' }],
        })
      ).toThrow(/leakPerMinute/i);

      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          failMode: 'invalid',
          buckets: [{ scope: 'ip', capacity: 5, leakPerMinute: 5, keyGenerator: () => 'k' }],
        })
      ).toThrow(/failMode/i);
    });
  });

  describe('Joint atomicity, nonexistent emails, expiry & stale formats', () => {
    it('does NOT charge the IP bucket when the account bucket rejects (jointly atomic)', async () => {
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'target@example.com', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
        expect(res.headers['x-ratelimit-scope']).toBe('account');
        expect(res.headers['x-ratelimit-remaining']).toBe(String(5 - i));
      }

      // 6th attempt for target@example.com is blocked by account bucket.
      const blockedByAccount = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'target@example.com', password: 'WrongPassword123!' });
      expect(blockedByAccount.status).toBe(429);
      expect(blockedByAccount.headers['x-ratelimit-scope']).toBe('account');
      expect(blockedByAccount.headers['retry-after']).toBe('12');

      // IP bucket level must STILL be 5 (NOT 6!).
      const ipKey = Array.from(fakeRedis.store.keys()).find((k) => k.startsWith('rl:ip:'));
      expect(fakeRedis.store.get(ipKey).level).toBe(5);

      // Therefore 5 MORE login attempts for different emails still succeed before IP hits 10!
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: `other${i}@example.com`, password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
      }

      // 11th accepted-level attempt overflows the IP bucket.
      const blockedByIp = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'overflow@example.com', password: 'WrongPassword123!' });
      expect(blockedByIp.status).toBe(429);
      expect(blockedByIp.headers['x-ratelimit-scope']).toBe('ip');
      expect(blockedByIp.headers['retry-after']).toBe('6');

      // Health endpoint stays exempt even when IP bucket is full.
      const health = await request(app).get('/health');
      expect(health.status).toBe(200);
    });

    it('rate-limits nonexistent email addresses identically to real accounts', async () => {
      for (let i = 0; i < 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'doesnotexist@example.com', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
      }

      const sixth = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'DOESNOTEXIST@example.com', password: 'WrongPassword123!' });
      expect(sixth.status).toBe(429);
      expect(sixth.headers['x-ratelimit-scope']).toBe('account');
      expect(sixth.headers['retry-after']).toBe('12');

      const accKey = `rl:account:login:${hashIdentifier('doesnotexist@example.com')}`;
      expect(fakeRedis.store.has(accKey)).toBe(true);
    });

    it('resets safely when encountering old token-bucket key format or expired keys', async () => {
      const oldIpKey = 'rl:ip:::ffff:127.0.0.1';
      fakeRedis.store.set(oldIpKey, {
        tokens: 0,
        last_refill_ms: now,
        expiresAt: now + 60_000,
      });

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'fresh@example.com', password: 'WrongPassword123!' });
      expect(res.status).toBe(401);

      // Expired key also resets cleanly.
      now += 130_000;
      const afterExpiry = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'fresh@example.com', password: 'WrongPassword123!' });
      expect(afterExpiry.status).toBe(401);
      expect(afterExpiry.headers['x-ratelimit-remaining']).toBe('4');
    });

    it('checks only IP bucket when login email is missing so validation returns 400', async () => {
      const res = await request(app).post('/api/v1/auth/login').send({ password: 'abc' });
      expect(res.status).toBe(400);
      expect(fakeRedis.eval).toHaveBeenCalledTimes(1);
      expect(fakeRedis.eval.mock.calls[0][1]).toBe(1); // Only 1 key (IP) passed!
    });
  });

  describe('Multiple Express service instances sharing Redis', () => {
    it('enforces shared account limits across two separate Express app instances', async () => {
      const instanceA = app.createApp({ redisClient: fakeRedis });
      const instanceB = app.createApp({ redisClient: fakeRedis });

      // 3 attempts on instanceA + 2 on instanceB = 5 total shared in Redis.
      for (let i = 0; i < 3; i += 1) {
        const res = await request(instanceA)
          .post('/api/v1/auth/login')
          .send({ email: 'shared@example.com', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
      }

      for (let i = 0; i < 2; i += 1) {
        const res = await request(instanceB)
          .post('/api/v1/auth/login')
          .send({ email: 'SHARED@example.com', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
      }

      // 6th attempt on instanceA is rejected with 429!
      const blocked = await request(instanceA)
        .post('/api/v1/auth/login')
        .send({ email: 'shared@example.com', password: 'WrongPassword123!' });
      expect(blocked.status).toBe(429);
      expect(blocked.headers['x-ratelimit-scope']).toBe('account');

      // After 6s only 0.5 leaks -> still rejected (Retry-After: 6).
      now += 6_000;
      const atSix = await request(instanceB)
        .post('/api/v1/auth/login')
        .send({ email: 'shared@example.com', password: 'WrongPassword123!' });
      expect(atSix.status).toBe(429);
      expect(atSix.headers['retry-after']).toBe('6');

      // After 12s total, 1 slot drains -> allowed!
      now += 6_000;
      const atTwelve = await request(instanceA)
        .post('/api/v1/auth/login')
        .send({ email: 'shared@example.com', password: 'WrongPassword123!' });
      expect(atTwelve.status).toBe(401);
    });
  });

  describe('Redis outage behavior', () => {
    it('allows requests when failMode is open', async () => {
      const failingRedis = { eval: jest.fn().mockRejectedValue(new Error('Redis down')) };
      const { ipLimiter } = createAuthRateLimiters({
        getRedisClient: () => failingRedis,
        config: {
          keyPrefix: 'rl',
          ipCapacity: 5,
          ipLeakPerMinute: 5,
          accountCapacity: 5,
          accountLeakPerMinute: 5,
          failMode: 'open',
        },
      });

      const res = createMockRes();
      const next = jest.fn();
      await ipLimiter({ ip: '1.1.1.1' }, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 503 when failMode is closed', async () => {
      const failingRedis = { eval: jest.fn().mockRejectedValue(new Error('Redis down')) };
      const { ipLimiter } = createAuthRateLimiters({
        getRedisClient: () => failingRedis,
        config: {
          keyPrefix: 'rl',
          ipCapacity: 5,
          ipLeakPerMinute: 5,
          accountCapacity: 5,
          accountLeakPerMinute: 5,
          failMode: 'closed',
        },
      });

      const res = createMockRes();
      const next = jest.fn();
      await ipLimiter({ ip: '1.1.1.1' }, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(503);
      expect(res.body.success).toBe(false);
    });
  });
});
