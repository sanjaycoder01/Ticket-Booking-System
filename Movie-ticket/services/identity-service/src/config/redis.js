const Redis = require('ioredis');

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6379';

let redisClient = null;

function createRedisClient(url = process.env.REDIS_URL || DEFAULT_REDIS_URL) {
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy(times) {
      // Exponential backoff capped at 5 seconds; never spam reconnects.
      return Math.min(times * 200, 5000);
    },
  });

  client.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('Redis client error:', err.message);
    }
  });

  return client;
}

function getRedisClient() {
  if (!redisClient) {
    redisClient = createRedisClient();
  }
  return redisClient;
}

async function connectRedis(url) {
  const client = url ? createRedisClient(url) : getRedisClient();

  if (client.status === 'ready' || client.status === 'connecting') {
    return client;
  }

  await client.connect();
  if (!redisClient) {
    redisClient = client;
  }
  return client;
}

async function disconnectRedis() {
  if (!redisClient) {
    return;
  }

  const client = redisClient;
  redisClient = null;

  if (client.status === 'ready' || client.status === 'connect') {
    await client.quit();
  } else {
    client.disconnect();
  }
}

module.exports = {
  DEFAULT_REDIS_URL,
  createRedisClient,
  getRedisClient,
  connectRedis,
  disconnectRedis,
};
