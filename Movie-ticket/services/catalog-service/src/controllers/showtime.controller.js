const showtimeService = require('../services/showtime.service');

async function createShowtime(req, res, next) {
  try {
    const showtime = await showtimeService.createShowtime(req.body);
    return res.status(201).json({
      success: true,
      message: 'Showtime created successfully',
      data: showtime,
    });
  } catch (err) {
    return next(err);
  }
}

async function listShowtimes(req, res, next) {
  try {
    const { movieId, screenId, city, date, status } = req.query;
    const isAdmin = Boolean(req.user && req.user.role === 'ADMIN');
    const showtimes = await showtimeService.listShowtimes({
      movieId,
      screenId,
      city,
      date,
      status,
      isAdmin,
    });
    return res.status(200).json({
      success: true,
      data: showtimes,
    });
  } catch (err) {
    return next(err);
  }
}

async function listShowtimesByMovie(req, res, next) {
  try {
    const { city, date, status } = req.query;
    const isAdmin = Boolean(req.user && req.user.role === 'ADMIN');
    const showtimes = await showtimeService.listShowtimesByMovie(req.params.id, {
      city,
      date,
      status,
      isAdmin,
    });
    return res.status(200).json({
      success: true,
      data: showtimes,
    });
  } catch (err) {
    return next(err);
  }
}

async function getShowtimeById(req, res, next) {
  try {
    const isAdmin = Boolean(req.user && req.user.role === 'ADMIN');
    const showtime = await showtimeService.getShowtimeById(req.params.id, { isAdmin });
    return res.status(200).json({
      success: true,
      data: showtime,
    });
  } catch (err) {
    return next(err);
  }
}

async function cancelShowtime(req, res, next) {
  try {
    const showtime = await showtimeService.cancelShowtime(req.params.id);
    return res.status(200).json({
      success: true,
      message: 'Showtime cancelled successfully',
      data: showtime,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createShowtime,
  listShowtimes,
  listShowtimesByMovie,
  getShowtimeById,
  cancelShowtime,
};
