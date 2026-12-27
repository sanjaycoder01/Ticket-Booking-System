const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-leaky-bucket-tests';

const { createLeakyBucketLimiter } = require('../src/middleware/leakyBucket');
const app = require('../src/app');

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

function invokeLimiter(limiter, ip = '10.0.0.1') {
  const req = { ip };
  const res = createMockRes();
  const next = jest.fn();
  limiter(req, res, next);
  return { res, next };
}

describe('Leaky Bucket Rate Limiter (5 capacity, 5 req/min)', () => {
  let now;
  let nowSpy;

  beforeEach(() => {
    now = 1_700_000_000_000;
    nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    app.locals.rateLimiter.reset();
  });

  afterEach(() => {
    nowSpy.mockRestore();
  });

  describe('Configuration validation', () => {
    it('throws for invalid capacity or leak rate', () => {
      expect(() => createLeakyBucketLimiter({ capacity: 0 })).toThrow(/capacity/i);
      expect(() => createLeakyBucketLimiter({ capacity: -5 })).toThrow(/capacity/i);
      expect(() => createLeakyBucketLimiter({ leakRatePerMinute: 0 })).toThrow(/leakRatePerMinute/i);
      expect(() => createLeakyBucketLimiter({ leakRatePerMinute: -1 })).toThrow(/leakRatePerMinute/i);
    });
  });

  describe('Unit behavior', () => {
    it('allows 5 burst requests and tracks remaining capacity headers', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 1; i <= 5; i += 1) {
        const { res, next } = invokeLimiter(limiter);
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.headers['X-RateLimit-Limit']).toBe('5');
        expect(res.headers['X-RateLimit-Remaining']).toBe(String(5 - i));
      }
    });

    it('rejects the 6th immediate request with 429 and Retry-After: 12', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 0; i < 5; i += 1) {
        invokeLimiter(limiter);
      }

      const { res, next } = invokeLimiter(limiter);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(429);
      expect(res.headers['X-RateLimit-Limit']).toBe('5');
      expect(res.headers['X-RateLimit-Remaining']).toBe('0');
      expect(res.headers['Retry-After']).toBe('12');
      expect(res.body).toEqual({
        success: false,
        message: 'Too many requests. Please try again later.',
      });
    });

    it('does not allow a request after only 6 seconds (0.5 leaked), then allows at 12 seconds (1.0 leaked)', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 0; i < 5; i += 1) {
        invokeLimiter(limiter);
      }

      // 6 seconds later: only 0.5 request leaked -> level is 4.5, adding 1 would overflow.
      now += 6_000;
      const atSixSeconds = invokeLimiter(limiter);
      expect(atSixSeconds.next).not.toHaveBeenCalled();
      expect(atSixSeconds.res.statusCode).toBe(429);
      expect(atSixSeconds.res.headers['Retry-After']).toBe('6');

      // Another 6 seconds later (12s total): 1.0 request leaked -> level is 4.0, allowed!
      now += 6_000;
      const atTwelveSeconds = invokeLimiter(limiter);
      expect(atTwelveSeconds.next).toHaveBeenCalledTimes(1);
      expect(atTwelveSeconds.res.headers['X-RateLimit-Remaining']).toBe('0');

      // Immediate next request overflows again.
      const overflowAgain = invokeLimiter(limiter);
      expect(overflowAgain.next).not.toHaveBeenCalled();
      expect(overflowAgain.res.statusCode).toBe(429);
      expect(overflowAgain.res.headers['Retry-After']).toBe('12');
    });

    it('fully drains the bucket after 60 seconds and allows 5 requests again', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 0; i < 5; i += 1) {
        invokeLimiter(limiter);
      }

      now += 60_000;

      for (let i = 0; i < 5; i += 1) {
        const { next } = invokeLimiter(limiter);
        expect(next).toHaveBeenCalledTimes(1);
      }

      const sixth = invokeLimiter(limiter);
      expect(sixth.next).not.toHaveBeenCalled();
      expect(sixth.res.statusCode).toBe(429);
    });

    it('caps draining at 0 after long idle periods (never grants more than capacity)', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      invokeLimiter(limiter);
      now += 10 * 60_000; // 10 minutes idle

      for (let i = 0; i < 5; i += 1) {
        const { next } = invokeLimiter(limiter);
        expect(next).toHaveBeenCalledTimes(1);
      }

      const sixth = invokeLimiter(limiter);
      expect(sixth.next).not.toHaveBeenCalled();
      expect(sixth.res.statusCode).toBe(429);
    });

    it('tracks buckets independently per client IP', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 0; i < 5; i += 1) {
        invokeLimiter(limiter, '10.0.0.1');
      }

      const blockedClientA = invokeLimiter(limiter, '10.0.0.1');
      expect(blockedClientA.res.statusCode).toBe(429);

      const allowedClientB = invokeLimiter(limiter, '10.0.0.2');
      expect(allowedClientB.next).toHaveBeenCalledTimes(1);
      expect(allowedClientB.res.headers['X-RateLimit-Remaining']).toBe('4');
    });

    it('clears all buckets when reset() is called', () => {
      const limiter = createLeakyBucketLimiter({ capacity: 5, leakRatePerMinute: 5 });

      for (let i = 0; i < 5; i += 1) {
        invokeLimiter(limiter);
      }
      expect(limiter.getBucketCount()).toBe(1);

      limiter.reset();
      expect(limiter.getBucketCount()).toBe(0);

      const afterReset = invokeLimiter(limiter);
      expect(afterReset.next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Express app integration', () => {
    it('allows 5 requests to /api/v1/*, returns 429 on the 6th, and exempts /health', async () => {
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app).get('/api/v1/users/me');
        // No JWT was provided, so auth middleware returns 401 (meaning limiter allowed it).
        expect(res.status).toBe(401);
        expect(res.headers['x-ratelimit-limit']).toBe('5');
        expect(res.headers['x-ratelimit-remaining']).toBe(String(5 - i));
      }

      const blocked = await request(app).get('/api/v1/users/me');
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBe('12');
      expect(blocked.body).toEqual({
        success: false,
        message: 'Too many requests. Please try again later.',
      });

      // Health endpoint must stay accessible even when API bucket is full.
      const health = await request(app).get('/health');
      expect(health.status).toBe(200);
      expect(health.body.status).toBe('ok');

      // Wait 12 seconds -> 1 request leaks -> next /api/v1 request is allowed past limiter.
      now += 12_000;
      const afterLeak = await request(app).get('/api/v1/users/me');
      expect(afterLeak.status).toBe(401);
      expect(afterLeak.headers['x-ratelimit-remaining']).toBe('0');
    });
  });
});
