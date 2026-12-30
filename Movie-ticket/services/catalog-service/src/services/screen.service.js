const { Theatre } = require('../models/theatre.model');
const { Screen, SCREEN_STATUSES } = require('../models/screen.model');
const AppError = require('../utils/appError');
const { isValidObjectId, isPositiveInteger } = require('../utils/validators');

function validateSeatLayoutAndSeats({ seatLayout, seats, totalSeats }) {
  if (!seatLayout || !isPositiveInteger(seatLayout.rows) || !isPositiveInteger(seatLayout.columns)) {
    throw new AppError('seatLayout.rows and seatLayout.columns must be positive integers', 400);
  }

  if (!Array.isArray(seats) || seats.length === 0) {
    throw new AppError('Screen must contain at least one seat', 400);
  }

  const seenSeatNumbers = new Set();
  for (const seat of seats) {
    if (!seat || typeof seat.seatNumber !== 'string' || !seat.seatNumber.trim()) {
      throw new AppError('Every seat must have a valid seatNumber', 400);
    }

    const normalizedSeatNumber = seat.seatNumber.trim().toUpperCase();
    if (seenSeatNumbers.has(normalizedSeatNumber)) {
      throw new AppError(`Duplicate seatNumber found: ${normalizedSeatNumber}`, 400);
    }
    seenSeatNumbers.add(normalizedSeatNumber);

    if (!isPositiveInteger(seat.column) || seat.column > seatLayout.columns) {
      throw new AppError(
        `Seat ${normalizedSeatNumber} column must be between 1 and ${seatLayout.columns}`,
        400
      );
    }
  }

  const computedTotal = seats.length;
  if (totalSeats !== undefined && totalSeats !== computedTotal) {
    throw new AppError(`totalSeats (${totalSeats}) must match seats.length (${computedTotal})`, 400);
  }

  return computedTotal;
}

async function createScreen(input) {
  const { theatreId, name, screenType, seatLayout, seats, totalSeats, status } = input || {};

  if (!isValidObjectId(theatreId)) {
    throw new AppError('Invalid theatreId', 400);
  }

  if (status !== undefined && !SCREEN_STATUSES.includes(status)) {
    throw new AppError(`Status must be one of: ${SCREEN_STATUSES.join(', ')}`, 400);
  }

  // MongoDB does not enforce foreign keys; verify parent theatre explicitly.
  const theatre = await Theatre.findById(theatreId).lean();
  if (!theatre) {
    throw new AppError('Referenced theatre not found', 404);
  }
  if (theatre.status !== 'ACTIVE') {
    throw new AppError('Cannot add a screen to an inactive theatre', 400);
  }

  const resolvedTotalSeats = validateSeatLayoutAndSeats({ seatLayout, seats, totalSeats });

  try {
    const screen = await Screen.create({
      theatreId,
      name,
      screenType,
      totalSeats: resolvedTotalSeats,
      seatLayout,
      seats,
      status: status || 'ACTIVE',
    });

    return screen;
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError('A screen with that name already exists in this theatre', 409);
    }
    throw err;
  }
}

async function listScreensByTheatre(theatreId) {
  if (!isValidObjectId(theatreId)) {
    throw new AppError('Invalid theatreId', 400);
  }

  return Screen.find({ theatreId }).sort({ name: 1 }).lean();
}

async function getScreenById(id) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid screen ID', 400);
  }

  const screen = await Screen.findById(id)
    .populate('theatreId', 'name slug city locality status')
    .lean();

  if (!screen) {
    throw new AppError('Screen not found', 404);
  }

  return screen;
}

module.exports = {
  createScreen,
  listScreensByTheatre,
  getScreenById,
  validateSeatLayoutAndSeats,
};
