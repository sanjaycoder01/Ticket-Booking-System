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

function verifyBearerToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return null;
  }

  // Resolve secret OUTSIDE try/catch so missing config surfaces as 500, not 401.
  const secret = getJwtSecret();
  const issuer = getJwtIssuer();

  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer,
    });

    if (!payload.sub || !ALLOWED_ROLES.includes(payload.role)) {
      return null;
    }

    return {
      id: payload.sub,
      role: payload.role,
    };
  } catch {
    return null;
  }
}

/**
 * Local JWT verification — Catalog Service NEVER queries identity_db.
 * Currently uses HS256 (matching Identity Service V1). When upgraded to RS256,
 * replace secret lookup here with the Identity Service public key.
 */
function authenticate(req, res, next) {
  let user;
  try {
    user = verifyBearerToken(req.headers.authorization);
  } catch (err) {
    return next(err);
  }

  if (!user) {
    return next(new AppError('Authentication token is missing or invalid', 401));
  }

  req.user = user;
  return next();
}

/**
 * Optional auth for public read routes: if a valid Bearer token is present,
 * populates req.user so ADMIN callers can view non-public statuses (DRAFT/INACTIVE/CANCELLED).
 */
function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return next();
  }

  try {
    const user = verifyBearerToken(authHeader);
    if (user) {
      req.user = user;
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

authenticate.optionalAuthenticate = optionalAuthenticate;
module.exports = authenticate;
