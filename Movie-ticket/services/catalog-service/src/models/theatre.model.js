const mongoose = require('mongoose');
const { SLUG_REGEX } = require('../utils/validators');

const THEATRE_STATUSES = Object.freeze(['ACTIVE', 'INACTIVE']);

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, required: [true, 'address.line1 is required'], trim: true },
    line2: { type: String, trim: true, default: '' },
    state: { type: String, required: [true, 'address.state is required'], trim: true },
    country: {
      type: String,
      required: [true, 'address.country is required'],
      trim: true,
      default: 'India',
    },
    postalCode: { type: String, required: [true, 'address.postalCode is required'], trim: true },
  },
  { _id: false }
);

const locationSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: [true, 'location.coordinates is required'],
      validate: {
        validator: (coords) =>
          Array.isArray(coords) &&
          coords.length === 2 &&
          Number.isFinite(coords[0]) &&
          Number.isFinite(coords[1]) &&
          coords[0] >= -180 &&
          coords[0] <= 180 &&
          coords[1] >= -90 &&
          coords[1] <= 90,
        message: 'location.coordinates must be [longitude, latitude] within valid bounds',
      },
    },
  },
  { _id: false }
);

const theatreSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Theatre name is required'],
      trim: true,
      minlength: [1, 'Theatre name cannot be empty'],
      maxlength: [200, 'Theatre name must be at most 200 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Slug is required'],
      trim: true,
      lowercase: true,
      match: [SLUG_REGEX, 'Slug must be URL-safe (lowercase letters, numbers, hyphens)'],
    },
    city: {
      type: String,
      required: [true, 'City is required'],
      trim: true,
    },
    locality: {
      type: String,
      required: [true, 'Locality is required'],
      trim: true,
    },
    address: {
      type: addressSchema,
      required: [true, 'Address is required'],
    },
    location: {
      type: locationSchema,
      required: [true, 'Location is required'],
    },
    facilities: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: {
        values: THEATRE_STATUSES,
        message: `Status must be one of: ${THEATRE_STATUSES.join(', ')}`,
      },
      default: 'ACTIVE',
    },
  },
  {
    collection: 'theatres',
    timestamps: true,
  }
);

theatreSchema.index({ slug: 1 }, { unique: true });
theatreSchema.index({ city: 1, status: 1 });
theatreSchema.index({ location: '2dsphere' });

const Theatre = mongoose.model('Theatre', theatreSchema);

module.exports = {
  Theatre,
  THEATRE_STATUSES,
};
