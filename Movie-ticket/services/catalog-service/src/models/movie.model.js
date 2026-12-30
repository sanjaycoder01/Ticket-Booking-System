const mongoose = require('mongoose');
const { SLUG_REGEX, isPositiveInteger, isValidHttpUrl } = require('../utils/validators');

const MOVIE_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
const CERTIFICATIONS = Object.freeze(['U', 'UA', 'A', 'S']);

const movieSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      minlength: [1, 'Title cannot be empty'],
      maxlength: [200, 'Title must be at most 200 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Slug is required'],
      trim: true,
      lowercase: true,
      match: [SLUG_REGEX, 'Slug must be URL-safe (lowercase letters, numbers, hyphens)'],
    },
    synopsis: {
      type: String,
      required: [true, 'Synopsis is required'],
      trim: true,
      minlength: [1, 'Synopsis cannot be empty'],
    },
    durationMinutes: {
      type: Number,
      required: [true, 'durationMinutes is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'durationMinutes must be a positive integer',
      },
    },
    genres: {
      type: [String],
      required: [true, 'At least one genre is required'],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one genre is required',
      },
    },
    languages: {
      type: [String],
      required: [true, 'At least one language is required'],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one language is required',
      },
    },
    certification: {
      type: String,
      required: [true, 'Certification is required'],
      enum: {
        values: CERTIFICATIONS,
        message: `Certification must be one of: ${CERTIFICATIONS.join(', ')}`,
      },
    },
    releaseDate: {
      type: Date,
      required: [true, 'releaseDate is required'],
    },
    posterUrl: {
      type: String,
      trim: true,
      validate: {
        validator: (v) => v === undefined || v === null || v === '' || isValidHttpUrl(v),
        message: 'posterUrl must be a valid http or https URL',
      },
    },
    bannerUrl: {
      type: String,
      trim: true,
      validate: {
        validator: (v) => v === undefined || v === null || v === '' || isValidHttpUrl(v),
        message: 'bannerUrl must be a valid http or https URL',
      },
    },
    status: {
      type: String,
      enum: {
        values: MOVIE_STATUSES,
        message: `Status must be one of: ${MOVIE_STATUSES.join(', ')}`,
      },
      default: 'DRAFT',
    },
  },
  {
    collection: 'movies',
    timestamps: true,
  }
);

movieSchema.index({ slug: 1 }, { unique: true });
movieSchema.index({ status: 1, releaseDate: -1 });
movieSchema.index({ title: 'text' });
// Split array indexes — MongoDB forbids indexing two parallel arrays in one compound index.
movieSchema.index({ status: 1, genres: 1, releaseDate: -1 });
movieSchema.index({ status: 1, languages: 1, releaseDate: -1 });

const Movie = mongoose.model('Movie', movieSchema);

module.exports = {
  Movie,
  MOVIE_STATUSES,
  CERTIFICATIONS,
};
