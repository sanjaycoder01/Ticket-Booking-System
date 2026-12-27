const mongoose = require('mongoose');
const { User } = require('../models/user.model');
const AppError = require('../utils/appError');

async function getCurrentUser(userId) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new AppError('Authentication token is missing or invalid', 401);
  }

  const user = await User.findById(userId);
  if (!user || !user.isActive) {
    throw new AppError('Authentication token is missing or invalid', 401);
  }

  return user.toPublicProfile();
}

module.exports = {
  getCurrentUser,
};
