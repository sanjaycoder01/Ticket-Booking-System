const mongoose = require('mongoose');
const { isPositiveInteger } = require('../utils/validators');

const SCREEN_STATUSES = Object.freeze(['ACTIVE', 'INACTIVE']);
const SCREEN_TYPES = Object.freeze(['STANDARD', 'IMAX', 'DOLBY_ATMOS', '4DX']);
const SEAT_CATEGORIES = Object.freeze(['SILVER', 'GOLD', 'PREMIUM', 'RECLINER']);

const seatLayoutSchema = new mongoose.Schema(
  {
    rows: {
      type: Number,
      required: [true, 'seatLayout.rows is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'seatLayout.rows must be a positive integer',
      },
    },
    columns: {
      type: Number,
      required: [true, 'seatLayout.columns is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'seatLayout.columns must be a positive integer',
      },
    },
  },
  { _id: false }
);

const seatSchema = new mongoose.Schema(
  {
    seatNumber: {
      type: String,
      required: [true, 'seatNumber is required'],
      trim: true,
      uppercase: true,
    },
    row: {
      type: String,
      required: [true, 'row is required'],
      trim: true,
      uppercase: true,
    },
    column: {
      type: Number,
      required: [true, 'column is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'column must be a positive integer',
      },
    },
    category: {
      type: String,
      required: [true, 'seat category is required'],
      enum: {
        values: SEAT_CATEGORIES,
        message: `Seat category must be one of: ${SEAT_CATEGORIES.join(', ')}`,
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false }
);

const screenSchema = new mongoose.Schema(
  {
    theatreId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Theatre',
      required: [true, 'theatreId is required'],
    },
    name: {
      type: String,
      required: [true, 'Screen name is required'],
      trim: true,
      minlength: [1, 'Screen name cannot be empty'],
      maxlength: [100, 'Screen name must be at most 100 characters'],
    },
    screenType: {
      type: String,
      required: [true, 'screenType is required'],
      enum: {
        values: SCREEN_TYPES,
        message: `screenType must be one of: ${SCREEN_TYPES.join(', ')}`,
      },
    },
    totalSeats: {
      type: Number,
      required: [true, 'totalSeats is required'],
      validate: {
        validator: isPositiveInteger,
        message: 'totalSeats must be a positive integer',
      },
    },
    seatLayout: {
      type: seatLayoutSchema,
      required: [true, 'seatLayout is required'],
    },
    seats: {
      type: [seatSchema],
      required: [true, 'seats are required'],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'Screen must contain at least one seat',
      },
    },
    status: {
      type: String,
      enum: {
        values: SCREEN_STATUSES,
        message: `Status must be one of: ${SCREEN_STATUSES.join(', ')}`,
      },
      default: 'ACTIVE',
    },
    // Bumped inside transactions when scheduling showtimes to serialize concurrent writes per screen.
    scheduleVersion: {
      type: Number,
      default: 0,
    },
  },
  {
    collection: 'screens',
    timestamps: true,
  }
);

screenSchema.index({ theatreId: 1, name: 1 }, { unique: true });
screenSchema.index({ theatreId: 1, status: 1 });

const Screen = mongoose.model('Screen', screenSchema);

module.exports = {
  Screen,
  SCREEN_STATUSES,
  SCREEN_TYPES,
  SEAT_CATEGORIES,
};
