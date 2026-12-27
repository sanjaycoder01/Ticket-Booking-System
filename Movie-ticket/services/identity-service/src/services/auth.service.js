const bcrypt = require('bcrypt');
const { User, EMAIL_REGEX } = require('../models/user.model');
const AppError = require('../utils/appError');
const { generateAccessToken, getExpiresInSeconds } = require('../utils/token');

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72; // bcrypt silently truncates inputs longer than 72 UTF-8 bytes.
const DEFAULT_SALT_ROUNDS = 12;
const MIN_SALT_ROUNDS = 10;

// Lazily generated dummy hash so nonexistent-email logins still run bcrypt.compare
// (reduces timing differences that could leak whether an account exists).
let dummyHashPromise = null;
function getDummyPasswordHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash('dummy-timing-equalization-password', getSaltRounds());
  }
  return dummyHashPromise;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function getSaltRounds() {
  const parsed = Number.parseInt(process.env.BCRYPT_SALT_ROUNDS, 10);
  if (Number.isNaN(parsed) || parsed < MIN_SALT_ROUNDS) {
    return DEFAULT_SALT_ROUNDS;
  }
  return parsed;
}

function validateRegistrationInput({ name, email, password }) {
  if (typeof name !== 'string') {
    throw new AppError('Name is required', 400);
  }
  const trimmedName = name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 100) {
    throw new AppError('Name must be between 2 and 100 characters', 400);
  }

  if (typeof email !== 'string') {
    throw new AppError('Email is required', 400);
  }
  const normalizedEmail = normalizeEmail(email);
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    throw new AppError('Email must be a valid email address', 400);
  }

  if (typeof password !== 'string') {
    throw new AppError('Password is required', 400);
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`, 400);
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new AppError(`Password must not exceed ${MAX_PASSWORD_BYTES} bytes`, 400);
  }

  return {
    name: trimmedName,
    email: normalizedEmail,
    password,
  };
}

function validateLoginInput({ email, password }) {
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new AppError('Email and password are required', 400);
  }

  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw new AppError('Email and password are required', 400);
  }

  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new AppError('Invalid email or password', 401);
  }

  return {
    email: normalizedEmail,
    password,
  };
}

async function registerUser(input) {
  const { name, email, password } = validateRegistrationInput(input);

  const existingUser = await User.findOne({ email }).lean();
  if (existingUser) {
    throw new AppError('Email is already registered', 409);
  }

  const passwordHash = await bcrypt.hash(password, getSaltRounds());

  try {
    // Public registration always assigns CUSTOMER; never accept role from clients.
    const user = await User.create({
      name,
      email,
      passwordHash,
      role: 'CUSTOMER',
    });

    return user.toPublicProfile();
  } catch (err) {
    // Unique index protects against concurrent signups with the same email.
    if (err && err.code === 11000) {
      throw new AppError('Email is already registered', 409);
    }
    throw err;
  }
}

async function loginUser(input) {
  const { email, password } = validateLoginInput(input);

  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user) {
    await bcrypt.compare(password, await getDummyPasswordHash());
    throw new AppError('Invalid email or password', 401);
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password', 401);
  }

  // Checked after password verification so we do not leak account status publicly.
  if (!user.isActive) {
    throw new AppError('Account is deactivated', 403);
  }

  const accessToken = generateAccessToken(user);

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresIn: getExpiresInSeconds(),
    user: user.toPublicProfile(),
  };
}

module.exports = {
  registerUser,
  loginUser,
  normalizeEmail,
};
