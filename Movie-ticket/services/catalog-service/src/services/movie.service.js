const { Movie, MOVIE_STATUSES } = require('../models/movie.model');
const AppError = require('../utils/appError');
const {
  isValidObjectId,
  normalizeStringArray,
  escapeRegex,
} = require('../utils/validators');

function parseDate(value, fieldName) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    throw new AppError(`${fieldName} must be a valid date`, 400);
  }
  return date;
}

async function createMovie(input) {
  const {
    title,
    slug,
    synopsis,
    durationMinutes,
    genres,
    languages,
    certification,
    releaseDate,
    posterUrl,
    bannerUrl,
    status,
  } = input || {};

  if (status !== undefined && !MOVIE_STATUSES.includes(status)) {
    throw new AppError(`Status must be one of: ${MOVIE_STATUSES.join(', ')}`, 400);
  }

  try {
    const movie = await Movie.create({
      title,
      slug,
      synopsis,
      durationMinutes,
      genres: normalizeStringArray(genres),
      languages: normalizeStringArray(languages),
      certification,
      releaseDate: parseDate(releaseDate, 'releaseDate'),
      posterUrl,
      bannerUrl,
      status: status || 'DRAFT',
    });

    return movie;
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError('A movie with that slug already exists', 409);
    }
    throw err;
  }
}

async function listMovies({ status, genre, language, search } = {}) {
  const filter = {};

  if (status) {
    if (!MOVIE_STATUSES.includes(status)) {
      throw new AppError(`Status must be one of: ${MOVIE_STATUSES.join(', ')}`, 400);
    }
    filter.status = status;
  } else {
    // Public catalogue defaults to published movies only.
    filter.status = 'PUBLISHED';
  }

  if (genre) {
    filter.genres = genre.trim().toUpperCase();
  }

  if (language) {
    filter.languages = language.trim().toUpperCase();
  }

  if (search && typeof search === 'string' && search.trim()) {
    filter.title = { $regex: escapeRegex(search.trim()), $options: 'i' };
  }

  return Movie.find(filter).sort({ releaseDate: -1 }).lean();
}

async function getMovieById(id) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid movie ID', 400);
  }

  const movie = await Movie.findById(id).lean();
  if (!movie) {
    throw new AppError('Movie not found', 404);
  }

  return movie;
}

async function updateMovie(id, input) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid movie ID', 400);
  }

  const allowedFields = [
    'title',
    'slug',
    'synopsis',
    'durationMinutes',
    'genres',
    'languages',
    'certification',
    'releaseDate',
    'posterUrl',
    'bannerUrl',
    'status',
  ];

  const updates = {};
  for (const field of allowedFields) {
    if (input && input[field] !== undefined) {
      if (field === 'genres' || field === 'languages') {
        updates[field] = normalizeStringArray(input[field]);
      } else if (field === 'releaseDate') {
        updates[field] = parseDate(input[field], 'releaseDate');
      } else {
        updates[field] = input[field];
      }
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError('No valid fields provided for update', 400);
  }

  try {
    const movie = await Movie.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    }).lean();

    if (!movie) {
      throw new AppError('Movie not found', 404);
    }

    return movie;
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError('A movie with that slug already exists', 409);
    }
    throw err;
  }
}

module.exports = {
  createMovie,
  listMovies,
  getMovieById,
  updateMovie,
};
