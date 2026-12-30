const { Theatre, THEATRE_STATUSES } = require('../models/theatre.model');
const AppError = require('../utils/appError');
const {
  isValidObjectId,
  assertOptionalStringQuery,
  normalizeStringArray,
  escapeRegex,
} = require('../utils/validators');

async function createTheatre(input) {
  const { name, slug, city, locality, address, location, facilities, status } = input || {};

  if (status !== undefined && !THEATRE_STATUSES.includes(status)) {
    throw new AppError(`Status must be one of: ${THEATRE_STATUSES.join(', ')}`, 400);
  }

  try {
    const theatre = await Theatre.create({
      name,
      slug,
      city,
      locality,
      address,
      location,
      facilities: normalizeStringArray(facilities),
      status: status || 'ACTIVE',
    });

    return theatre;
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError('A theatre with that slug already exists', 409);
    }
    throw err;
  }
}

async function listTheatres({ city, status, isAdmin = false } = {}) {
  const safeCity = assertOptionalStringQuery(city, 'city');
  const safeStatus = assertOptionalStringQuery(status, 'status');

  const filter = {};

  if (safeStatus !== undefined) {
    if (!THEATRE_STATUSES.includes(safeStatus)) {
      throw new AppError(`Status must be one of: ${THEATRE_STATUSES.join(', ')}`, 400);
    }
    if (safeStatus !== 'ACTIVE' && !isAdmin) {
      throw new AppError('Only administrators can filter inactive theatres', 403);
    }
    filter.status = safeStatus;
  } else {
    filter.status = 'ACTIVE';
  }

  if (safeCity && safeCity.trim()) {
    filter.city = { $regex: `^${escapeRegex(safeCity.trim())}$`, $options: 'i' };
  }

  return Theatre.find(filter).sort({ name: 1 }).lean();
}

async function getTheatreById(id, { isAdmin = false } = {}) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid theatre ID', 400);
  }

  const theatre = await Theatre.findById(id).lean();
  if (!theatre || (!isAdmin && theatre.status !== 'ACTIVE')) {
    throw new AppError('Theatre not found', 404);
  }

  return theatre;
}

async function updateTheatre(id, input) {
  if (!isValidObjectId(id)) {
    throw new AppError('Invalid theatre ID', 400);
  }

  const allowedFields = [
    'name',
    'slug',
    'city',
    'locality',
    'address',
    'location',
    'facilities',
    'status',
  ];

  const updates = {};
  for (const field of allowedFields) {
    if (input && input[field] !== undefined) {
      updates[field] =
        field === 'facilities' ? normalizeStringArray(input[field]) : input[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError('No valid fields provided for update', 400);
  }

  try {
    const theatre = await Theatre.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    }).lean();

    if (!theatre) {
      throw new AppError('Theatre not found', 404);
    }

    return theatre;
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError('A theatre with that slug already exists', 409);
    }
    throw err;
  }
}

module.exports = {
  createTheatre,
  listTheatres,
  getTheatreById,
  updateTheatre,
};
