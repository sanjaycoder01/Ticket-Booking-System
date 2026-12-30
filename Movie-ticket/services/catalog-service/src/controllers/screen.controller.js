const screenService = require('../services/screen.service');

async function createScreen(req, res, next) {
  try {
    const screen = await screenService.createScreen(req.body);
    return res.status(201).json({
      success: true,
      message: 'Screen created successfully',
      data: screen,
    });
  } catch (err) {
    return next(err);
  }
}

async function listScreensByTheatre(req, res, next) {
  try {
    const screens = await screenService.listScreensByTheatre(req.params.theatreId);
    return res.status(200).json({
      success: true,
      data: screens,
    });
  } catch (err) {
    return next(err);
  }
}

async function getScreenById(req, res, next) {
  try {
    const screen = await screenService.getScreenById(req.params.id);
    return res.status(200).json({
      success: true,
      data: screen,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createScreen,
  listScreensByTheatre,
  getScreenById,
};
