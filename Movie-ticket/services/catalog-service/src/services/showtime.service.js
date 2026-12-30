const mongoose = require('mongoose');
const { Movie } = require('../models/movie.model');
const { Theatre } = require('../models/theatre.model');
const { Screen } = require('../models/screen.model');
const { Showtime, SHOWTIME_STATUSES } = require('../models/showtime.model');
const AppError = require('../utils/appError');
const {
  isValidObjectId,
  assertOptionalStringQuery,
  isPositiveInteger,
  escapeRegex,
} = require('../utils/validators');

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value, fieldName) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    throw new AppError(`${fieldName} must be a valid ISO date`, 400);
  }
  return date;
}

/**
 * Parses a YYYY-MM-DD query param into a half-open UTC day range [dayStart, nextDayStart).
 * Note: for strict local-city day boundaries later, adjust using the theatre's timezone offset.
 */
function parseDayRange(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_ONLY_REGEX.test(dateStr.trim())) {
    throw new AppError('date must be in YYYY-MM-DD format', 400);
  }
  const trimmed = dateStr.trim();
  const start = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== trimmed) {
    throw new AppError('date must be a valid calendar date (YYYY-MM-DD)', 400);
  }
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

function buildShowtimeAggregationPipeline({
  movieId,
  screenId,
  city,
  dateRange,
  status,
  includeUnpublishedMovies = false,
}) {
  const initialMatch = { status };
  if (movieId) {
    initialMatch.movieId = new mongoose.Types.ObjectId(movieId);
  }
  if (screenId) {
    initialMatch.screenId = new mongoose.Types.ObjectId(screenId);
  }
  if (dateRange) {
    initialMatch.startTime = { $gte: dateRange.start, $lt: dateRange.end };
  }

  const pipeline = [
    { $match: initialMatch },
    {
      $lookup: {
        from: 'screens',
        localField: 'screenId',
        foreignField: '_id',
        as: 'screen',
      },
    },
    { $unwind: '$screen' },
    { $match: { 'screen.status': 'ACTIVE' } },
    {
      $lookup: {
        from: 'theatres',
        localField: 'screen.theatreId',
        foreignField: '_id',
        as: 'theatre',
      },
    },
    { $unwind: '$theatre' },
  ];

  const theatreMatch = { 'theatre.status': 'ACTIVE' };
  if (city && typeof city === 'string' && city.trim()) {
    theatreMatch['theatre.city'] = {
      $regex: `^${escapeRegex(city.trim())}$`,
      $options: 'i',
    };
  }
  pipeline.push({ $match: theatreMatch });

  pipeline.push(
    {
      $lookup: {
        from: 'movies',
        localField: 'movieId',
        foreignField: '_id',
        as: 'movie',
      },
    },
    { $unwind: '$movie' },
    ...(includeUnpublishedMovies ? [] : [{ $match: { 'movie.status': 'PUBLISHED' } }]),
    { $sort: { startTime: 1 } },
    {
      $project: {
        _id: 1,
        movieId: 1,
        screenId: 1,
        startTime: 1,
        endTime: 1,
        timezone: 1,
        pricing: 1,
        status: 1,
        createdAt: 1,
        updatedAt: 1,
        movie: {
          _id: '$movie._id',
          title: '$movie.title',
          slug: '$movie.slug',
          durationMinutes: '$movie.durationMinutes',
          certification: '$movie.certification',
          languages: '$movie.languages',
          genres: '$movie.genres',
          status: '$movie.status',
        },
        screen: {
          _id: '$screen._id',
          name: '$screen.name',
          screenType: '$screen.screenType',
          totalSeats: '$screen.totalSeats',
          status: '$screen.status',
        },
        theatre: {
          _id: '$theatre._id',
          name: '$theatre.name',
          slug: '$theatre.slug',
          city: '$theatre.city',
          locality: '$theatre.locality',
          address: '$theatre.address',
          status: '$theatre.status',
        },
      },
    }
  );

  return pipeline;
}

function validatePricingAgainstScreen(pricing, activeSeatCategories) {
  if (activeSeatCategories.size === 0) {
    throw new AppError('Screen must have at least one active seat', 400);
  }

  if (!Array.isArray(pricing) || pricing.length === 0) {
    throw new AppError('At least one pricing category is required', 400);
  }

  const seenCategories = new Set();
  for (const tier of pricing) {
    if (!tier || typeof tier.category !== 'string' || !tier.category.trim()) {
      throw new AppError('Every pricing entry must include a category', 400);
    }

    const category = tier.category.trim().toUpperCase();
    if (seenCategories.has(category)) {
      throw new AppError(`Duplicate pricing category: ${category}`, 400);
    }
    seenCategories.add(category);

    if (!isPositiveInteger(tier.pricePaise)) {
      throw new AppError(`pricePaise for ${category} must be a positive integer`, 400);
    }

    if (!activeSeatCategories.has(category)) {
      throw new AppError(
        `Pricing category ${category} does not exist among active seats on this screen`,
        400
      );
    }
  }

  for (const activeCategory of activeSeatCategories) {
    if (!seenCategories.has(activeCategory)) {
      throw new AppError(
        `Missing pricing for active seat category: ${activeCategory}`,
        400
      );
    }
  }
}

async function createShowtime(input) {
  const { movieId, screenId, startTime, endTime, timezone, pricing } = input || {};

  if (!isValidObjectId(movieId)) {
    throw new AppError('Invalid movieId', 400);
  }
  if (!isValidObjectId(screenId)) {
    throw new AppError('Invalid screenId', 400);
  }

  const start = parseDate(startTime, 'startTime');
  const end = parseDate(endTime, 'endTime');

  if (end <= start) {
    throw new AppError('endTime must be after startTime', 400);
  }

  // 1. Validate Movie exists and is PUBLISHED.
  const movie = await Movie.findById(movieId).lean();
  if (!movie) {
    throw new AppError('Referenced movie not found', 404);
  }
  if (movie.status !== 'PUBLISHED') {
    throw new AppError('Showtimes can only be created for PUBLISHED movies', 400);
  }

  const minDurationMs = movie.durationMinutes * 60 * 1000;
  if (end.getTime() - start.getTime() < minDurationMs) {
    throw new AppError(
      `Showtime window must be at least ${movie.durationMinutes} minutes long`,
      400
    );
  }

  // 2. Validate Screen exists and is ACTIVE.
  const screen = await Screen.findById(screenId).lean();
  if (!screen) {
    throw new AppError('Referenced screen not found', 404);
  }
  if (screen.status !== 'ACTIVE') {
    throw new AppError('Showtimes can only be created on ACTIVE screens', 400);
  }

  // 3. Validate Screen's parent Theatre exists and is ACTIVE.
  const theatre = await Theatre.findById(screen.theatreId).lean();
  if (!theatre) {
    throw new AppError('Parent theatre not found', 404);
  }
  if (theatre.status !== 'ACTIVE') {
    throw new AppError('Showtimes cannot be created for an INACTIVE theatre', 400);
  }

  // 4. Validate active seats and pricing alignment.
  const activeSeatCategories = new Set(
    (screen.seats || []).filter((s) => s.isActive !== false).map((s) => s.category)
  );
  validatePricingAgainstScreen(pricing, activeSeatCategories);

  const normalizedPricing = pricing.map((tier) => ({
    category: tier.category.trim().toUpperCase(),
    pricePaise: tier.pricePaise,
    currency: tier.currency ? tier.currency.trim().toUpperCase() : 'INR',
  }));

  const payload = {
    movieId,
    screenId,
    startTime: start,
    endTime: end,
    timezone: timezone || 'Asia/Kolkata',
    pricing: normalizedPricing,
    status: 'SCHEDULED',
  };

  // In production / replica-set mode, serialize concurrent showtime writes on the same screen
  // by bumping Screen.scheduleVersion inside a MongoDB transaction.
  if (process.env.USE_TRANSACTIONS === 'true' || process.env.NODE_ENV === 'production') {
    const session = await mongoose.startSession();
    try {
      let createdShowtime;
      await session.withTransaction(async () => {
        const lockedScreen = await Screen.findOneAndUpdate(
          { _id: screenId, status: 'ACTIVE' },
          { $inc: { scheduleVersion: 1 } },
          { session, new: true }
        );
        if (!lockedScreen) {
          throw new AppError('Referenced screen not found or inactive', 400);
        }

        const overlappingInTx = await Showtime.exists({
          screenId,
          status: 'SCHEDULED',
          startTime: { $lt: end },
          endTime: { $gt: start },
        }).session(session);
        if (overlappingInTx) {
          throw new AppError(
            'Showtime overlaps with an existing scheduled show on this screen',
            409
          );
        }

        const [created] = await Showtime.create([payload], { session });
        createdShowtime = created;
      });
      return createdShowtime;
    } catch (err) {
      if (
        err &&
        (err.code === 112 ||
          (Array.isArray(err.errorLabels) && err.errorLabels.includes('TransientTransactionError')))
      ) {
        throw new AppError('Concurrent showtime update detected; please retry', 409);
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  // Standalone local-dev path (no replica set): check overlap then create.
  const overlapping = await Showtime.exists({
    screenId,
    status: 'SCHEDULED',
    startTime: { $lt: end },
    endTime: { $gt: start },
  });
  if (overlapping) {
    throw new AppError('Showtime overlaps with an existing scheduled show on this screen', 409);
  }

  return Showtime.create(payload);
}

async function listShowtimes({ movieId, screenId, city, date, status, isAdmin = false } = {}) {
  const safeMovieId = assertOptionalStringQuery(movieId, 'movieId');
  const safeScreenId = assertOptionalStringQuery(screenId, 'screenId');
  const safeCity = assertOptionalStringQuery(city, 'city');
  const safeDate = assertOptionalStringQuery(date, 'date');
  const safeStatus = assertOptionalStringQuery(status, 'status');

  const resolvedStatus = safeStatus !== undefined ? safeStatus : 'SCHEDULED';
  if (!SHOWTIME_STATUSES.includes(resolvedStatus)) {
    throw new AppError(`Status must be one of: ${SHOWTIME_STATUSES.join(', ')}`, 400);
  }
  if (resolvedStatus !== 'SCHEDULED' && !isAdmin) {
    throw new AppError('Only administrators can filter non-scheduled showtimes', 403);
  }

  if (safeMovieId && !isValidObjectId(safeMovieId)) {
    throw new AppError('Invalid movieId', 400);
  }
  if (safeScreenId && !isValidObjectId(safeScreenId)) {
    throw new AppError('Invalid screenId', 400);
  }

  const hasCityFilter = Boolean(safeCity && safeCity.trim());
  const dateRange = safeDate ? parseDayRange(safeDate) : null;

  // Use MongoDB aggregation pipeline when joining/filtering across theatre city or date.
  if (hasCityFilter || dateRange) {
    const pipeline = buildShowtimeAggregationPipeline({
      movieId: safeMovieId,
      screenId: safeScreenId,
      city: safeCity,
      dateRange,
      status: resolvedStatus,
      includeUnpublishedMovies: isAdmin,
    });
    return Showtime.aggregate(pipeline);
  }

  // Use simple indexed query for direct movieId / screenId lookups.
  const filter = { status: resolvedStatus };
  if (safeMovieId) {
    filter.movieId = safeMovieId;
  }
  if (safeScreenId) {
    filter.screenId = safeScreenId;
  }

  const showtimes = await Showtime.find(filter)
    .populate('movieId', 'title slug durationMinutes certification languages genres status')
    .populate({
      path: 'screenId',
      select: 'name screenType totalSeats theatreId status',
      populate: {
        path: 'theatreId',
        select: 'name slug city locality address status',
      },
    })
    .sort({ startTime: 1 })
    .lean();

  if (isAdmin) {
    return showtimes;
  }

  return showtimes.filter((s) => s.movieId && s.movieId.status === 'PUBLISHED');
}

async function listShowtimesByMovie(movieId, { city, date, status, isAdmin = false } = {}) {
  if (!isValidObjectId(movieId)) {
    throw new AppError('Invalid movie ID', 400);
  }

  const safeCity = assertOptionalStringQuery(city, 'city');
  const safeDate = assertOptionalStringQuery(date, 'date');
  const safeStatus = assertOptionalStringQuery(status, 'status');

  const resolvedStatus = safeStatus !== undefined ? safeStatus : 'SCHEDULED';
  if (!SHOWTIME_STATUSES.includes(resolvedStatus)) {
    throw new AppError(`Status must be one of: ${SHOWTIME_STATUSES.join(', ')}`, 400);
  }
  if (resolvedStatus !== 'SCHEDULED' && !isAdmin) {
    throw new AppError('Only administrators can filter non-scheduled showtimes', 403);
  }

  const movie = await Movie.findById(movieId).select('_id status').lean();
  if (!movie || (!isAdmin && movie.status !== 'PUBLISHED')) {
    throw new AppError('Movie not found', 404);
  }

  const dateRange = safeDate ? parseDayRange(safeDate) : null;
  const pipeline = buildShowtimeAggregationPipeline({
    movieId,
    city: safeCity,
    dateRange,
    status: resolvedStatus,
    includeUnpublishedMovies: isAdmin,
  });

  return Showtime.aggregate(pipeline);
}

async function getShowtimeById(id, { isAdmin = false } = {}) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid showtime ID', 400);
  }

  const showtime = await Showtime.findById(id)
    .populate('movieId', 'title slug durationMinutes certification languages genres status')
    .populate({
      path: 'screenId',
      select: 'name screenType totalSeats seatLayout seats theatreId status',
      populate: {
        path: 'theatreId',
        select: 'name slug city locality address status',
      },
    })
    .lean();

  if (
    !showtime ||
    (!isAdmin &&
      (showtime.status !== 'SCHEDULED' ||
        !showtime.movieId ||
        showtime.movieId.status !== 'PUBLISHED'))
  ) {
    throw new AppError('Showtime not found', 404);
  }

  return showtime;
}

async function cancelShowtime(id) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid showtime ID', 400);
  }

  // Atomic state transition prevents double-cancel races under concurrent requests.
  const updated = await Showtime.findOneAndUpdate(
    { _id: id, status: 'SCHEDULED' },
    { $set: { status: 'CANCELLED' } },
    { new: true }
  );

  if (!updated) {
    const existing = await Showtime.exists({ _id: id });
    if (!existing) {
      throw new AppError('Showtime not found', 404);
    }
    throw new AppError('Showtime is already cancelled or completed', 409);
  }

  return updated;
}

module.exports = {
  createShowtime,
  listShowtimes,
  listShowtimesByMovie,
  getShowtimeById,
  cancelShowtime,
  validatePricingAgainstScreen,
  buildShowtimeAggregationPipeline,
  parseDayRange,
};
