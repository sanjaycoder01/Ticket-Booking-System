require('dotenv').config();

const app = require('./app');
const { connectDatabase, disconnectDatabase } = require('./config/database');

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

  await connectDatabase();
  console.log('Identity Service connected to MongoDB');

  const server = app.listen(PORT, () => {
    console.log(`Identity Service listening on port ${PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down Identity Service...`);
    server.close(async () => {
      await disconnectDatabase();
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
