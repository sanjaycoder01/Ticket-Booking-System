const express = require('express');
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const errorHandler = require('./middleware/errorHandler');
const { getRedisClient } = require('./config/redis');
const {
  createAuthRateLimiters,
  loadRateLimitConfigFromEnv,
} = require('./middleware/redisRateLimiter');
const AppError = require('./utils/appError');

const app = express();

// Resolve Redis client dynamically so tests can inject a mock/dedicated client on app.locals.
const { ipLimiter, loginAccountLimiter } = createAuthRateLimiters({
  getRedisClient: () => app.locals.redisClient || getRedisClient(),
  config: loadRateLimitConfigFromEnv(),
});

app.locals.rateLimiters = {
  ipLimiter,
  loginAccountLimiter,
};

app.use(express.json());

app.get('/health', (req, res) => {
  return res.status(200).json({
    success: true,
    service: 'identity-service',
    status: 'ok',
  });
});

// Two independent Redis-backed rate limits:
// 1. IP-based limit across /api/v1/* (configure `trust proxy` behind API Gateway later)
// 2. Account-based limit specifically on POST /api/v1/auth/login
app.use('/api/v1', ipLimiter);
app.post('/api/v1/auth/login', loginAccountLimiter);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);

app.use((req, res, next) => {
  return next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
});

app.use(errorHandler);

module.exports = app;
