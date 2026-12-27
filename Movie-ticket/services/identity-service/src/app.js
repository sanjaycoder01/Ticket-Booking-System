const express = require('express');
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const errorHandler = require('./middleware/errorHandler');
const { getRedisClient } = require('./config/redis');
const {
  createAuthRateLimiters,
  loadRateLimitConfigFromEnv,
  parseTrustProxy,
} = require('./middleware/redisRateLimiter');
const AppError = require('./utils/appError');

function createApp({ redisClient, rateLimitConfig } = {}) {
  const app = express();

  // Only trust reverse-proxy forwarding headers when explicitly configured.
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  if (redisClient) {
    app.locals.redisClient = redisClient;
  }

  // Resolve Redis client dynamically so tests can inject a mock/dedicated client on app.locals.
  const { ipLimiter, loginLimiter } = createAuthRateLimiters({
    getRedisClient: () => app.locals.redisClient || getRedisClient(),
    config: rateLimitConfig || loadRateLimitConfigFromEnv(),
  });

  app.locals.rateLimiters = {
    ipLimiter,
    loginLimiter,
  };

  app.use(express.json());

  app.get('/health', (req, res) => {
    return res.status(200).json({
      success: true,
      service: 'identity-service',
      status: 'ok',
    });
  });

  // Rate limiting:
  // - POST /api/v1/auth/login evaluates BOTH IP and account buckets atomically in one Lua call.
  // - All other /api/v1/* routes evaluate only the IP bucket.
  app.use('/api/v1', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/auth/login') {
      return loginLimiter(req, res, next);
    }
    return ipLimiter(req, res, next);
  });

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/users', userRoutes);

  app.use((req, res, next) => {
    return next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
  });

  app.use(errorHandler);

  return app;
}

const app = createApp();
app.createApp = createApp;

module.exports = app;
