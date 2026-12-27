const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-redis-rate-limiter-tests';

const {
  LEAKY_BUCKET_LUA,
  calculateTtlMs,
  hashIdentifier,
  createRedisLeakyBucketLimiter,
  createAuthRateLimiters,
} = require('../src/middleware/redisRateLimiter');
const { User } = require('../src/models/user.model');
const app = require('../src/app');

/**
 * In-memory fake Redis mirroring the exact semantics of LEAKY_BUCKET_LUA
 * (level fills up to capacity, leaks continuously, auto-expires via TTL)
 * so tests run deterministically even when Redis isn't started.
 */
function createFakeRedis(getNow = () => Date.now()) {
  const store = new Map();

  const evalFn = jest.fn(async (script, numKeys, key, capArg, rateArg, nowArg, reqArg, ttlArg) => {
    expect(script).toBe(LEAKY_BUCKET_LUA);
    expect(numKeys).toBe(1);

    const capacity = Number(capArg);
    const leakRatePerMs = Number(rateArg);
    const nowMs = Number(nowArg);
    const requested = Number(reqArg);
    const ttlMs = Number(ttlArg);

    const existing = store.get(key);
    let level;
    let lastLeakMs;

    if (!existing || existing.expiresAt <= getNow()) {
      level = 0;
      lastLeakMs = nowMs;
    } else {
      level = existing.level;
      lastLeakMs = existing.lastLeakMs;
    }

    const elapsedMs = Math.max(0, nowMs - lastLeakMs);
    level = Math.max(0, level - elapsedMs * leakRatePerMs);
    lastLeakMs = nowMs;

    let allowed = 0;
    let retryAfterMs = 0;

    if (level + requested <= capacity) {
      level += requested;
      allowed = 1;
    } else {
      const overflow = level + requested - capacity;
      retryAfterMs = Math.ceil(overflow / leakRatePerMs);
    }

    store.set(key, {
      level,
      lastLeakMs,
      ttlMs,
      expiresAt: nowMs + ttlMs,
    });

    const remaining = Math.max(0, Math.floor(capacity - level));
    return [allowed, remaining, retryAfterMs];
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

describe('Redis Leaky Bucket Rate Limiter', () => {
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

  describe('Helpers & configuration', () => {
    it('calculates TTL as 2x full drain period with 60s minimum', () => {
      expect(calculateTtlMs(5, 5 / 60000)).toBe(120_000);
      expect(calculateTtlMs(10, 10 / 60000)).toBe(120_000);
      expect(calculateTtlMs(1, 10 / 60000)).toBe(60_000);
    });

    it('rejects invalid limiter options', () => {
      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          scope: 'ip',
          capacity: 0,
          leakPerMinute: 5,
          keyGenerator: () => 'k',
        })
      ).toThrow(/capacity/i);

      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          scope: 'ip',
          capacity: 5,
          leakPerMinute: -1,
          keyGenerator: () => 'k',
        })
      ).toThrow(/leakPerMinute/i);

      expect(() =>
        createRedisLeakyBucketLimiter({
          getRedisClient: () => fakeRedis,
          scope: 'ip',
          capacity: 5,
          leakPerMinute: 5,
          failMode: 'invalid',
          keyGenerator: () => 'k',
        })
      ).toThrow(/failMode/i);
    });
  });

  describe('Shared multi-instance & independent limits', () => {
    it('shares account bucket level across multiple Identity Service instances', async () => {
      const config = {
        keyPrefix: 'rl',
        ipCapacity: 100,
        ipLeakPerMinute: 100,
        accountCapacity: 5,
        accountLeakPerMinute: 5,
        failMode: 'open',
      };

      const instanceA = createAuthRateLimiters({ getRedisClient: () => fakeRedis, config });
      const instanceB = createAuthRateLimiters({ getRedisClient: () => fakeRedis, config });

      const sendLogin = async (limiter, ip, email) => {
        const req = { ip, body: { email } };
        const res = createMockRes();
        const next = jest.fn();
        await limiter.loginAccountLimiter(req, res, next);
        return { res, next };
      };

      // Distributed brute-force across 5 distinct IPs + 2 service instances for same account
      await sendLogin(instanceA, '1.1.1.1', 'Alice@Example.COM');
      await sendLogin(instanceB, '1.1.1.2', '  alice@example.com  ');
      await sendLogin(instanceA, '1.1.1.3', 'alice@example.com');
      await sendLogin(instanceB, '1.1.1.4', 'ALICE@example.com');
      const fifth = await sendLogin(instanceA, '1.1.1.5', 'alice@example.com');
      expect(fifth.next).toHaveBeenCalledTimes(1);
      expect(fifth.res.headers['X-RateLimit-Remaining']).toBe('0');

      // 6th attempt from a brand-new IP on instanceB overflows the bucket -> 429!
      const sixth = await sendLogin(instanceB, '9.9.9.9', 'alice@example.com');
      expect(sixth.next).not.toHaveBeenCalled();
      expect(sixth.res.statusCode).toBe(429);
      expect(sixth.res.headers['X-RateLimit-Scope']).toBe('account');
      expect(sixth.res.headers['Retry-After']).toBe('12');

      // Redis key uses hashed email, never plaintext email.
      const storedKeys = Array.from(fakeRedis.store.keys());
      expect(storedKeys).toEqual([`rl:account:login:${hashIdentifier('alice@example.com')}`]);
      expect(storedKeys[0]).not.toContain('alice');
      expect(fakeRedis.store.get(storedKeys[0]).level).toBe(5);

      // Another account from the same IP has its own empty bucket.
      const bob = await sendLogin(instanceB, '9.9.9.9', 'bob@example.com');
      expect(bob.next).toHaveBeenCalledTimes(1);
      expect(bob.res.headers['X-RateLimit-Remaining']).toBe('4');

      // After 6s only 0.5 leaks -> still overflows!
      now += 6_000;
      const atSixSeconds = await sendLogin(instanceA, '2.2.2.2', 'alice@example.com');
      expect(atSixSeconds.next).not.toHaveBeenCalled();
      expect(atSixSeconds.res.statusCode).toBe(429);
      expect(atSixSeconds.res.headers['Retry-After']).toBe('6');

      // After another 6s (12s total) 1.0 leaks -> level is 4.0 -> allowed!
      now += 6_000;
      const atTwelveSeconds = await sendLogin(instanceA, '2.2.2.2', 'alice@example.com');
      expect(atTwelveSeconds.next).toHaveBeenCalledTimes(1);
    });

    it('skips account limiter when email is missing or non-string', async () => {
      const { loginAccountLimiter } = createAuthRateLimiters({
        getRedisClient: () => fakeRedis,
      });

      const req = { ip: '1.1.1.1', body: {} };
      const res = createMockRes();
      const next = jest.fn();
      await loginAccountLimiter(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(fakeRedis.eval).not.toHaveBeenCalled();
    });
  });

  describe('Redis outage behavior', () => {
    it('allows requests when failMode is open', async () => {
      const failingRedis = { eval: jest.fn().mockRejectedValue(new Error('Redis down')) };
      const limiter = createRedisLeakyBucketLimiter({
        getRedisClient: () => failingRedis,
        scope: 'ip',
        capacity: 5,
        leakPerMinute: 5,
        failMode: 'open',
        keyGenerator: () => 'rl:ip:test',
      });

      const res = createMockRes();
      const next = jest.fn();
      await limiter({ ip: '1.1.1.1' }, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 503 when failMode is closed', async () => {
      const failingRedis = { eval: jest.fn().mockRejectedValue(new Error('Redis down')) };
      const limiter = createRedisLeakyBucketLimiter({
        getRedisClient: () => failingRedis,
        scope: 'ip',
        capacity: 5,
        leakPerMinute: 5,
        failMode: 'closed',
        keyGenerator: () => 'rl:ip:test',
      });

      const res = createMockRes();
      const next = jest.fn();
      await limiter({ ip: '1.1.1.1' }, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(503);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Express app integration', () => {
    it('enforces independent account limit (5) and IP limit (10) on login', async () => {
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'target@example.com', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
        expect(res.headers['x-ratelimit-scope']).toBe('account');
        expect(res.headers['x-ratelimit-remaining']).toBe(String(5 - i));
      }

      const blockedByAccount = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'target@example.com', password: 'WrongPassword123!' });
      expect(blockedByAccount.status).toBe(429);
      expect(blockedByAccount.headers['x-ratelimit-scope']).toBe('account');
      expect(blockedByAccount.headers['retry-after']).toBe('12');

      // Same IP can still try 4 different accounts until IP bucket (10 total) fills.
      for (let i = 1; i <= 4; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: `other${i}@example.com`, password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
      }

      // 11th request from this IP overflows the IP bucket (5 + 1 + 4 = 10 already filled).
      const blockedByIp = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'brandnew@example.com', password: 'WrongPassword123!' });
      expect(blockedByIp.status).toBe(429);
      expect(blockedByIp.headers['x-ratelimit-scope']).toBe('ip');

      // Health endpoint stays exempt.
      const health = await request(app).get('/health');
      expect(health.status).toBe(200);
    });
  });
});
