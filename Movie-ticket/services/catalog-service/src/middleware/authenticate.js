const jwt = require('jsonwebtoken');
const AppError = require('../utils/appError');

const ALLOWED_ROLES = Object.freeze(['CUSTOMER', 'ADMIN']);

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return secret;
}

function getJwtIssuer() {
  return process.env.JWT_ISSUER || 'identity-service';
}

/**
 * Local JWT verification — Catalog Service NEVER queries identity_db.
 * Currently uses HS256 (matching Identity Service V1). When upgraded to RS256,
 * replace secret lookup here with the Identity Service public key.
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AppError('Authentication token is missing or invalid', 401));
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return next(new AppError('Authentication token is missing or invalid', 401));
  }

  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: getJwtIssuer(),
    });

    if (!payload.sub || !ALLOWED_ROLES.includes(payload.role)) {
      return next(new AppError('Authentication token is missing or invalid', 401));
    }

    req.user = {
      id: payload.sub,
      role: payload.role,
    };

    return next();
  } catch {
    return next(new AppError('Authentication token is missing or invalid', 401));
  }
}

module.exports = authenticate;
