const mongoose = require('mongoose');
const { Movie } = require('../src/models/movie.model');
const { Theatre } = require('../src/models/theatre.model');
const { Screen } = require('../src/models/screen.model');
const { Showtime } = require('../src/models/showtime.model');

const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/catalog_db_integration_test';

let connected = false;

beforeAll(async () => {
  try {
    await mongoose.connect(TEST_MONGODB_URI, { serverSelectionTimeoutMS: 2000 });
    connected = true;
  } catch {
    connected = false;
  }
});

afterAll(async () => {
  if (connected) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

describe('MongoDB live index & constraint integration', () => {
  it('syncs all indexes across Movie, Theatre, Screen, and Showtime without errors', async () => {
    if (!connected) {
      return;
    }

    await Movie.syncIndexes();
    await Theatre.syncIndexes();
    await Screen.syncIndexes();
    await Showtime.syncIndexes();

    const movieIndexes = await Movie.collection.indexes();
    expect(movieIndexes.some((idx) => idx.name === 'slug_1' && idx.unique)).toBe(true);
    // MongoDB represents text indexes internally with `_fts: 'text'` and a `weights` map.
    expect(movieIndexes.some((idx) => idx.weights && idx.weights.title === 1)).toBe(true);
    expect(movieIndexes.some((idx) => idx.key.genres === 1 && idx.key.languages === 1)).toBe(false);
    expect(
      movieIndexes.some((idx) => idx.key.status === 1 && idx.key.genres === 1 && idx.key.releaseDate === -1)
    ).toBe(true);
    expect(
      movieIndexes.some((idx) => idx.key.status === 1 && idx.key.languages === 1 && idx.key.releaseDate === -1)
    ).toBe(true);

    const theatreIndexes = await Theatre.collection.indexes();
    expect(theatreIndexes.some((idx) => idx.key.location === '2dsphere')).toBe(true);

    const screenIndexes = await Screen.collection.indexes();
    expect(screenIndexes.some((idx) => idx.key.theatreId === 1 && idx.key.name === 1 && idx.unique)).toBe(
      true
    );
  });

  it('enforces unique slug constraint on movies (11000 duplicate key)', async () => {
    if (!connected) {
      return;
    }

    const doc = {
      title: 'Test Movie',
      slug: 'test-unique-slug',
      synopsis: 'Unique constraint test.',
      durationMinutes: 120,
      genres: ['ACTION'],
      languages: ['ENGLISH'],
      certification: 'UA',
      releaseDate: new Date('2026-01-01T00:00:00Z'),
      status: 'PUBLISHED',
    };

    await Movie.create(doc);
    await expect(Movie.create(doc)).rejects.toMatchObject({ code: 11000 });
  });
});
