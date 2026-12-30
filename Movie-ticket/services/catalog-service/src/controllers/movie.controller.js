const movieService = require('../services/movie.service');

async function createMovie(req, res, next) {
  try {
    const movie = await movieService.createMovie(req.body);
    return res.status(201).json({
      success: true,
      message: 'Movie created successfully',
      data: movie,
    });
  } catch (err) {
    return next(err);
  }
}

async function listMovies(req, res, next) {
  try {
    const { status, genre, language, search } = req.query;
    const movies = await movieService.listMovies({ status, genre, language, search });
    return res.status(200).json({
      success: true,
      data: movies,
    });
  } catch (err) {
    return next(err);
  }
}

async function getMovieById(req, res, next) {
  try {
    const movie = await movieService.getMovieById(req.params.id);
    return res.status(200).json({
      success: true,
      data: movie,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateMovie(req, res, next) {
  try {
    const movie = await movieService.updateMovie(req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: 'Movie updated successfully',
      data: movie,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createMovie,
  listMovies,
  getMovieById,
  updateMovie,
};
