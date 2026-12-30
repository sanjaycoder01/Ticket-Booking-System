const express = require('express');
const showtimeController = require('../controllers/showtime.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

const router = express.Router();

router.get('/', showtimeController.listShowtimes);
router.get('/:id', showtimeController.getShowtimeById);
router.post('/', authenticate, authorize('ADMIN'), showtimeController.createShowtime);
router.patch('/:id/cancel', authenticate, authorize('ADMIN'), showtimeController.cancelShowtime);

module.exports = router;
