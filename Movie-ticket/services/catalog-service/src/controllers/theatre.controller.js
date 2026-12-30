const theatreService = require('../services/theatre.service');

async function createTheatre(req, res, next) {
  try {
    const theatre = await theatreService.createTheatre(req.body);
    return res.status(201).json({
      success: true,
      message: 'Theatre created successfully',
      data: theatre,
    });
  } catch (err) {
    return next(err);
  }
}

async function listTheatres(req, res, next) {
  try {
    const { city, status } = req.query;
    const isAdmin = Boolean(req.user && req.user.role === 'ADMIN');
    const theatres = await theatreService.listTheatres({ city, status, isAdmin });
    return res.status(200).json({
      success: true,
      data: theatres,
    });
  } catch (err) {
    return next(err);
  }
}

async function getTheatreById(req, res, next) {
  try {
    const isAdmin = Boolean(req.user && req.user.role === 'ADMIN');
    const theatre = await theatreService.getTheatreById(req.params.id, { isAdmin });
    return res.status(200).json({
      success: true,
      data: theatre,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateTheatre(req, res, next) {
  try {
    const theatre = await theatreService.updateTheatre(req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: 'Theatre updated successfully',
      data: theatre,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createTheatre,
  listTheatres,
  getTheatreById,
  updateTheatre,
};
