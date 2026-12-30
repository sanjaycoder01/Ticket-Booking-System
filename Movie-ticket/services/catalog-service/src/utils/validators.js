const mongoose = require('mongoose');

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;

function isValidObjectId(value) {
  return typeof value === 'string' && mongoose.Types.ObjectId.isValid(value);
}

function isPositiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isValidHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) {
    return false;
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function normalizeStringArray(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  const unique = new Set();
  for (const item of values) {
    if (typeof item === 'string' && item.trim()) {
      unique.add(item.trim().toUpperCase());
    }
  }
  return Array.from(unique);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  SLUG_REGEX,
  CURRENCY_REGEX,
  isValidObjectId,
  isPositiveInteger,
  isValidHttpUrl,
  isValidTimezone,
  normalizeStringArray,
  escapeRegex,
};
