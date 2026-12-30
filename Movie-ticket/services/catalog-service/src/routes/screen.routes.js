const express = require('express');
const screenController = require('../controllers/screen.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

const router = express.Router();

router.get('/:id', screenController.getScreenById);
router.post('/', authenticate, authorize('ADMIN'), screenController.createScreen);

module.exports = router;
