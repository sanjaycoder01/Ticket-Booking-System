const jwt = require('jsonwebtoken');

const DEFAULT_EXPIRES_IN_SECONDS = 3600;
const JWT_ISSUER = 'identity-service';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return secret;
}

function getExpiresInSeconds() {
  const parsed = Number.parseInt(process.env.JWT_EXPIRES_IN, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return DEFAULT_EXPIRES_IN_SECONDS;
  }
  return parsed;
}

/**
 * Signs an access token containing only non-sensitive identity claims.
 * V1 uses HS256 for simple local setup. When other services verify tokens
 * independently, swap signing/verification here to RS256 (private/public keys).
 */
function generateAccessToken(user) {
  const payload = {
    sub: user.id || user._id.toString(),
    role: user.role,
  };

  return jwt.sign(payload, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    expiresIn: getExpiresInSeconds(),
  });
}

function verifyAccessToken(token) {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: ['HS256'],
    issuer: JWT_ISSUER,
  });
}

module.exports = {
  JWT_ISSUER,
  generateAccessToken,
  verifyAccessToken,
  getExpiresInSeconds,
};
