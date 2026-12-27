const AppError = require('../utils/appError');
const { verifyAccessToken } = require('../utils/token');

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
    const payload = verifyAccessToken(token);

    if (!payload.sub || !payload.role) {
      return next(new AppError('Authentication token is missing or invalid', 401));
    }

    req.user = {
      id: payload.sub,
      role: payload.role,
    };

    return next();
  } catch (err) {
    return next(new AppError('Authentication token is missing or invalid', 401));
  }
}

module.exports = authenticate;
