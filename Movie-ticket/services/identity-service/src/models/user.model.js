const mongoose = require('mongoose');

const ROLES = Object.freeze(['CUSTOMER', 'ADMIN']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [100, 'Name must be at most 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true,
      match: [EMAIL_REGEX, 'Email must be a valid email address'],
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false,
    },
    role: {
      type: String,
      enum: {
        values: ROLES,
        message: 'Role must be either CUSTOMER or ADMIN',
      },
      default: 'CUSTOMER',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
  },
  {
    collection: 'users',
    timestamps: true,
  }
);

// Enforces email uniqueness at the database level even under concurrent signups.
userSchema.index({ email: 1 }, { unique: true });

// Explicit allowlist ensures passwordHash and internal fields are never leaked.
userSchema.methods.toPublicProfile = function toPublicProfile() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    role: this.role,
  };
};

const User = mongoose.model('User', userSchema);

module.exports = {
  User,
  ROLES,
  EMAIL_REGEX,
};
