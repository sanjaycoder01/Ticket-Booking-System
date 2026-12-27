const express = require('express');
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const errorHandler = require('./middleware/errorHandler');
const {
  createLeakyBucketLimiter,
  DEFAULT_CAPACITY,
  DEFAULT_LEAK_RATE_PER_MINUTE,
} = require('./middleware/leakyBucket');
const AppError = require('./utils/appError');

const app = express();

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

// Configure per-IP leaky bucket limiter for API endpoints (health check stays exempt).
// Note: configure `app.set('trust proxy', ...)` deliberately when placed behind an API Gateway.
const apiRateLimiter = createLeakyBucketLimiter({
  capacity: parsePositiveInt(process.env.RATE_LIMIT_CAPACITY, DEFAULT_CAPACITY),
  leakRatePerMinute: parsePositiveInt(
    process.env.RATE_LIMIT_PER_MINUTE,
    DEFAULT_LEAK_RATE_PER_MINUTE
  ),
});

app.locals.rateLimiter = apiRateLimiter;

app.use(express.json());

app.get('/health', (req, res) => {
  return res.status(200).json({
    success: true,
    service: 'identity-service',
    status: 'ok',
  });
});

app.use('/api/v1', apiRateLimiter);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);

app.use((req, res, next) => {
  return next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
});

app.use(errorHandler);

module.exports = app;
