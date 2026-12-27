const userService = require('../services/user.service');

async function getMe(req, res, next) {
  try {
    const user = await userService.getCurrentUser(req.user.id);

    return res.status(200).json({
      success: true,
      data: user,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getMe,
};
