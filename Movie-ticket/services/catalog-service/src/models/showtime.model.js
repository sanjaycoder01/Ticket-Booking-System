const mongoose = require('mongoose');
const { SEAT_CATEGORIES } = require('./screen.model');
const { CURRENCY_REGEX, isPositiveInteger, isValidTimezone } = require('../utils/validators');

const SHOWTIME_STATUSES = Object.freeze(['SCHEDULED', 'CANCELLED', 'COMPLETED']);

const pricingTierSchema = new mongoose.Schema(
  {
    category: {
      type: String,
      required: [true, 'pricing.category is required'],
      enum: {
        values: SEAT_CATEGORIES,
        message: `Pricing category must be one of: ${SEAT_CATEGORIES.join(', ')}`,
      },
    },
    pricePaise: {
      type: Number,
      required: [true, 'pricing.pricePaise is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'pricing.pricePaise must be a positive integer',
      },
    },
    currency: {
      type: String,
      required: [true, 'pricing.currency is required'],
      trim: true,
      uppercase: true,
      match: [CURRENCY_REGEX, 'currency must be a 3-letter ISO-4217 code'],
      default: 'INR',
    },
  },
  { _id: false }
);

const showtimeSchema = new mongoose.Schema(
  {
    movieId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Movie',
      required: [true, 'movieId is required'],
    },
    screenId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Screen',
      required: [true, 'screenId is required'],
    },
    startTime: {
      type: Date,
      required: [true, 'startTime is required'],
    },
    endTime: {
      type: Date,
      required: [true, 'endTime is required'],
    },
    timezone: {
      type: String,
      required: [true, 'timezone is required'],
      trim: true,
      default: 'Asia/Kolkata',
      validate: {
        validator: isValidTimezone,
        message: 'timezone must be a valid IANA timezone',
      },
    },
    pricing: {
      type: [pricingTierSchema],
      required: [true, 'pricing is required'],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one pricing category is required',
      },
    },
    status: {
      type: String,
      enum: {
        values: SHOWTIME_STATUSES,
        message: `Status must be one of: ${SHOWTIME_STATUSES.join(', ')}`,
      },
      default: 'SCHEDULED',
    },
  },
  {
    collection: 'showtimes',
    timestamps: true,
  }
);

showtimeSchema.index({ screenId: 1, status: 1, startTime: 1, endTime: 1 });
showtimeSchema.index({ movieId: 1, status: 1, startTime: 1 });
showtimeSchema.index({ status: 1, startTime: 1 });

const Showtime = mongoose.model('Showtime', showtimeSchema);

module.exports = {
  Showtime,
  SHOWTIME_STATUSES,
};
