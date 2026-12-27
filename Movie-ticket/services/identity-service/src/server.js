require('dotenv').config();

const app = require('./app');
const { connectDatabase, disconnectDatabase } = require('./config/database');
const { connectRedis, disconnectRedis } = require('./config/redis');
const { resolveDefaultFailMode } = require('./middleware/redisRateLimiter');

const PORT = Number.parseInt(process.env.PORT, 10) || 3001;

function validateEnvironment() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI environment variable is required');
  }
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is required');
  }
}

async function startServer() {
  validateEnvironment();

  const failMode = resolveDefaultFailMode();
  if (process.env.NODE_ENV === 'production' && failMode === 'open') {
    console.warn(
      'SECURITY WARNING: RATE_LIMIT_FAIL_MODE=open in production relaxes auth rate limits if Redis goes down.'
    );
  }

  await connectDatabase();
  console.log('Identity Service connected to MongoDB');

  try {
    await connectRedis();
    console.log(`Identity Service connected to Redis (rate-limit fail mode: ${failMode})`);
  } catch (err) {
    if (failMode === 'closed') {
      throw err;
    }
    console.warn(
      `Identity Service could not connect to Redis at startup (${err.message}); continuing in fail-open mode.`
    );
  }

  const server = app.listen(PORT, () => {
    console.log(`Identity Service listening on port ${PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down Identity Service...`);
    server.close(async () => {
      await Promise.allSettled([disconnectDatabase(), disconnectRedis()]);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start Identity Service:', err.message);
  process.exit(1);
});
