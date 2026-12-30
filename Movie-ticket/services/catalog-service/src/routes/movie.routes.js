const express = require('express');
const movieController = require('../controllers/movie.controller');
const showtimeController = require('../controllers/showtime.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

const router = express.Router();

router.get('/', authenticate.optionalAuthenticate, movieController.listMovies);
router.get(
  '/:id/showtimes',
  authenticate.optionalAuthenticate,
  showtimeController.listShowtimesByMovie
);
router.get('/:id', authenticate.optionalAuthenticate, movieController.getMovieById);
router.post('/', authenticate, authorize('ADMIN'), movieController.createMovie);
router.patch('/:id', authenticate, authorize('ADMIN'), movieController.updateMovie);

module.exports = router;
