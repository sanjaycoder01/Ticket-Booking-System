const express = require('express');
const theatreController = require('../controllers/theatre.controller');
const screenController = require('../controllers/screen.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

const router = express.Router();

router.get('/', authenticate.optionalAuthenticate, theatreController.listTheatres);
router.get('/:theatreId/screens', screenController.listScreensByTheatre);
router.get('/:id', authenticate.optionalAuthenticate, theatreController.getTheatreById);
router.post('/', authenticate, authorize('ADMIN'), theatreController.createTheatre);
router.patch('/:id', authenticate, authorize('ADMIN'), theatreController.updateTheatre);

module.exports = router;
