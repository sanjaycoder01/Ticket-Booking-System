const request = require('supertest');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-identity-service-jwt-tests';
process.env.JWT_EXPIRES_IN = '3600';
process.env.BCRYPT_SALT_ROUNDS = '10';

const app = require('../src/app');
const { User } = require('../src/models/user.model');

const store = new Map();
let idCounter = 1;

function makeDoc(data) {
  const doc = {
    _id: {
      toString: () => data._id,
    },
    name: data.name,
    email: data.email,
    passwordHash: data.passwordHash,
    role: data.role || 'CUSTOMER',
    isActive: data.isActive !== undefined ? data.isActive : true,
    isEmailVerified: data.isEmailVerified || false,
    toPublicProfile() {
      return {
        id: data._id,
        name: this.name,
        email: this.email,
        role: this.role,
      };
    },
  };
  return doc;
}

beforeEach(() => {
  store.clear();
  idCounter = 1;
  // Provide an isolated in-memory Redis stub matching MULTI_LEAKY_BUCKET_LUA response shape.
  app.locals.redisClient = {
    eval: jest.fn().mockImplementation(async (script, numKeys) => [
      1,
      0,
      0,
      ...Array.from({ length: numKeys }, () => 9),
    ]),
  };

  jest.spyOn(User, 'findOne').mockImplementation((query) => {
    const record = Array.from(store.values()).find((u) => u.email === query.email);
    const doc = record ? makeDoc(record) : null;
    return {
      lean: async () => (record ? { ...record } : null),
      select: async (projection) => {
        if (!doc) return null;
        if (projection === '+passwordHash') return doc;
        const { passwordHash, ...rest } = doc;
        return rest;
      },
    };
  });

  jest.spyOn(User, 'create').mockImplementation(async (data) => {
    const exists = Array.from(store.values()).some((u) => u.email === data.email);
    if (exists) {
      const dupErr = new Error('E11000 duplicate key error');
      dupErr.code = 11000;
      throw dupErr;
    }

    const _id = `507f1f77bcf86cd7994390${String(idCounter++).padStart(2, '0')}`;
    const record = {
      _id,
      name: data.name,
      email: data.email.trim().toLowerCase(),
      passwordHash: data.passwordHash,
      role: data.role || 'CUSTOMER',
      isActive: data.isActive !== undefined ? data.isActive : true,
      isEmailVerified: data.isEmailVerified || false,
    };
    store.set(_id, record);
    return makeDoc(record);
  });

  jest.spyOn(User, 'findById').mockImplementation(async (id) => {
    const record = store.get(id);
    return record ? makeDoc(record) : null;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Identity Service API', () => {
  describe('GET /health', () => {
    it('returns 200 ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        service: 'identity-service',
        status: 'ok',
      });
    });
  });

  describe('POST /api/v1/auth/register', () => {
    it('registers a user, hashes password, normalizes email, and hides passwordHash', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          name: '  Sanjay Kulkarni  ',
          email: '  Sanjay@Example.COM  ',
          password: 'StrongPassword123!',
          role: 'ADMIN', // Must be ignored!
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual({
        id: expect.any(String),
        name: 'Sanjay Kulkarni',
        email: 'sanjay@example.com',
        role: 'CUSTOMER',
      });
      expect(res.body.data.passwordHash).toBeUndefined();

      const saved = store.get(res.body.data.id);
      expect(saved.passwordHash).not.toBe('StrongPassword123!');
      expect(await bcrypt.compare('StrongPassword123!', saved.passwordHash)).toBe(true);
    });

    it('returns 409 when registering a duplicate email', async () => {
      await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay',
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });

      const res = await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay Duplicate',
        email: 'SANJAY@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });

    it('returns 409 on concurrent duplicate-key error (11000)', async () => {
      User.findOne.mockReturnValue({ lean: async () => null });
      User.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));

      const res = await request(app).post('/api/v1/auth/register').send({
        name: 'Race User',
        email: 'race@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });

    it('rejects passwords shorter than 8 characters', async () => {
      const res = await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay',
        email: 'sanjay@example.com',
        password: 'short',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('rejects passwords exceeding bcrypt 72-byte limit', async () => {
      const res = await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay',
        email: 'sanjay@example.com',
        password: 'a'.repeat(73),
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('rejects invalid email and invalid name', async () => {
      const badEmail = await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay',
        email: 'not-an-email',
        password: 'StrongPassword123!',
      });
      expect(badEmail.status).toBe(400);

      const badName = await request(app).post('/api/v1/auth/register').send({
        name: 'S',
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });
      expect(badName.status).toBe(400);
    });
  });

  describe('POST /api/v1/auth/login', () => {
    beforeEach(async () => {
      await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay Kulkarni',
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });
    });

    it('returns signed JWT and safe user profile on valid credentials', async () => {
      const res = await request(app).post('/api/v1/auth/login').send({
        email: 'SANJAY@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.tokenType).toBe('Bearer');
      expect(res.body.data.expiresIn).toBe(3600);
      expect(res.body.data.user.passwordHash).toBeUndefined();

      const decoded = jwt.verify(res.body.data.accessToken, process.env.JWT_SECRET);
      expect(decoded.sub).toBe(res.body.data.user.id);
      expect(decoded.role).toBe('CUSTOMER');
      expect(decoded.email).toBeUndefined();
      expect(decoded.password).toBeUndefined();
    });

    it('returns generic 401 for wrong password and unknown email', async () => {
      const wrongPass = await request(app).post('/api/v1/auth/login').send({
        email: 'sanjay@example.com',
        password: 'WrongPassword123!',
      });

      const unknownEmail = await request(app).post('/api/v1/auth/login').send({
        email: 'nobody@example.com',
        password: 'StrongPassword123!',
      });

      expect(wrongPass.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPass.body.message).toBe(unknownEmail.body.message);
    });

    it('returns 403 for deactivated account after valid password', async () => {
      const record = Array.from(store.values())[0];
      record.isActive = false;

      const res = await request(app).post('/api/v1/auth/login').send({
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });
  });

  describe('GET /api/v1/users/me', () => {
    it('returns current user profile for a valid JWT', async () => {
      await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay Kulkarni',
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });

      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });

      const res = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          id: loginRes.body.data.user.id,
          name: 'Sanjay Kulkarni',
          email: 'sanjay@example.com',
          role: 'CUSTOMER',
        },
      });
    });

    it('returns 401 when token is missing, malformed, or tampered', async () => {
      const missing = await request(app).get('/api/v1/users/me');
      expect(missing.status).toBe(401);

      const malformed = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', 'Token abc');
      expect(malformed.status).toBe(401);

      const tampered = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(tampered.status).toBe(401);

      const wrongIssuer = jwt.sign(
        { sub: '507f1f77bcf86cd799439001', role: 'CUSTOMER' },
        process.env.JWT_SECRET,
        { issuer: 'other-service', expiresIn: 3600 }
      );
      const badIssRes = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${wrongIssuer}`);
      expect(badIssRes.status).toBe(401);

      const badRole = jwt.sign(
        { sub: '507f1f77bcf86cd799439001', role: 'SUPER_ADMIN' },
        process.env.JWT_SECRET,
        { issuer: 'identity-service', expiresIn: 3600 }
      );
      const badRoleRes = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${badRole}`);
      expect(badRoleRes.status).toBe(401);
    });

    it('returns 401 when user from valid token is deactivated', async () => {
      await request(app).post('/api/v1/auth/register').send({
        name: 'Sanjay',
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });
      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: 'sanjay@example.com',
        password: 'StrongPassword123!',
      });

      const record = store.get(loginRes.body.data.user.id);
      record.isActive = false;

      const res = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`);

      expect(res.status).toBe(401);
    });
  });

  describe('Unknown routes', () => {
    it('returns 404 JSON error', async () => {
      const res = await request(app).get('/api/v1/does-not-exist');
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });
  });
});
