const mongoose = require('mongoose');
const { Movie } = require('../src/models/movie.model');
const { Theatre } = require('../src/models/theatre.model');
const { Screen } = require('../src/models/screen.model');
const { Showtime } = require('../src/models/showtime.model');

const sampleId = () => new mongoose.Types.ObjectId();

describe('Catalog Service Mongoose Models & Indexes', () => {
  describe('Movie model', () => {
    it('validates a valid movie document and declares expected indexes', () => {
      const movie = new Movie({
        title: 'Avengers: Endgame',
        slug: 'avengers-endgame',
        synopsis: 'Superheroes attempt to restore the universe.',
        durationMinutes: 181,
        genres: ['ACTION', 'SCI_FI'],
        languages: ['ENGLISH', 'HINDI'],
        certification: 'UA',
        releaseDate: new Date('2019-04-26T00:00:00Z'),
        posterUrl: 'https://example.com/poster.jpg',
        status: 'PUBLISHED',
      });

      expect(movie.validateSync()).toBeUndefined();

      const indexes = Movie.schema.indexes();
      expect(indexes).toEqual(
        expect.arrayContaining([
          [{ slug: 1 }, expect.objectContaining({ unique: true })],
          [{ title: 'text' }, expect.anything()],
          [{ status: 1, genres: 1, releaseDate: -1 }, expect.anything()],
          [{ status: 1, languages: 1, releaseDate: -1 }, expect.anything()],
        ])
      );
      // Ensure no parallel-array index remains (MongoDB forbids indexing two arrays together).
      const hasParallelArrayIndex = indexes.some(([fields]) => fields.genres && fields.languages);
      expect(hasParallelArrayIndex).toBe(false);
    });

    it('rejects non-integer duration, empty genres, and bad poster URL', () => {
      const movie = new Movie({
        title: 'Bad Movie',
        slug: 'Bad Slug!',
        synopsis: 'Test',
        durationMinutes: 120.5,
        genres: [],
        languages: ['ENGLISH'],
        certification: 'INVALID',
        releaseDate: new Date(),
        posterUrl: 'ftp://example.com/poster.jpg',
      });

      const err = movie.validateSync();
      expect(err.errors.slug).toBeDefined();
      expect(err.errors.durationMinutes).toBeDefined();
      expect(err.errors.genres).toBeDefined();
      expect(err.errors.certification).toBeDefined();
      expect(err.errors.posterUrl).toBeDefined();
    });
  });

  describe('Theatre model', () => {
    it('validates GeoJSON [longitude, latitude] and declares 2dsphere index', () => {
      const theatre = new Theatre({
        name: 'PVR Orion Mall',
        slug: 'pvr-orion-mall',
        city: 'Bengaluru',
        locality: 'Rajajinagar',
        address: {
          line1: 'Orion Mall',
          state: 'Karnataka',
          country: 'India',
          postalCode: '560055',
        },
        location: { type: 'Point', coordinates: [77.5553, 13.0113] },
      });

      expect(theatre.validateSync()).toBeUndefined();

      const indexes = Theatre.schema.indexes();
      expect(indexes).toEqual(
        expect.arrayContaining([
          [{ slug: 1 }, expect.objectContaining({ unique: true })],
          [{ location: '2dsphere' }, expect.anything()],
          [{ city: 1, status: 1 }, expect.anything()],
        ])
      );
    });

    it('rejects out-of-bounds GeoJSON coordinates', () => {
      const theatre = new Theatre({
        name: 'Bad Geo',
        slug: 'bad-geo',
        city: 'Bengaluru',
        locality: 'Test',
        address: { line1: 'Line', state: 'KA', postalCode: '560001' },
        location: { type: 'Point', coordinates: [190, 95] },
      });

      expect(theatre.validateSync().errors['location.coordinates']).toBeDefined();
    });
  });

  describe('Screen model', () => {
    it('references Theatre and declares unique { theatreId, name } index', () => {
      expect(Screen.schema.path('theatreId').options.ref).toBe('Theatre');

      const screen = new Screen({
        theatreId: sampleId(),
        name: 'Screen 1',
        screenType: 'IMAX',
        totalSeats: 2,
        seatLayout: { rows: 1, columns: 2 },
        seats: [
          { seatNumber: 'A1', row: 'A', column: 1, category: 'SILVER' },
          { seatNumber: 'A2', row: 'A', column: 2, category: 'GOLD' },
        ],
      });

      expect(screen.validateSync()).toBeUndefined();

      const indexes = Screen.schema.indexes();
      expect(indexes).toEqual(
        expect.arrayContaining([
          [{ theatreId: 1, name: 1 }, expect.objectContaining({ unique: true })],
        ])
      );
    });
  });

  describe('Showtime model', () => {
    it('references Movie and Screen without duplicating theatreId', () => {
      expect(Showtime.schema.path('movieId').options.ref).toBe('Movie');
      expect(Showtime.schema.path('screenId').options.ref).toBe('Screen');
      expect(Showtime.schema.path('theatreId')).toBeUndefined();

      const showtime = new Showtime({
        movieId: sampleId(),
        screenId: sampleId(),
        startTime: new Date('2027-01-10T13:00:00Z'),
        endTime: new Date('2027-01-10T16:01:00Z'),
        timezone: 'Asia/Kolkata',
        pricing: [
          { category: 'SILVER', pricePaise: 15000, currency: 'INR' },
          { category: 'GOLD', pricePaise: 20000, currency: 'INR' },
        ],
      });

      expect(showtime.validateSync()).toBeUndefined();

      const indexes = Showtime.schema.indexes();
      expect(indexes).toEqual(
        expect.arrayContaining([
          [{ screenId: 1, status: 1, startTime: 1, endTime: 1 }, expect.anything()],
          [{ movieId: 1, status: 1, startTime: 1 }, expect.anything()],
        ])
      );
    });

    it('rejects floating-point pricePaise and invalid timezone', () => {
      const showtime = new Showtime({
        movieId: sampleId(),
        screenId: sampleId(),
        startTime: new Date('2027-01-10T13:00:00Z'),
        endTime: new Date('2027-01-10T16:01:00Z'),
        timezone: 'Mars/Olympus',
        pricing: [{ category: 'GOLD', pricePaise: 199.99, currency: 'INR' }],
      });

      const err = showtime.validateSync();
      expect(err.errors.timezone).toBeDefined();
      expect(err.errors['pricing.0.pricePaise']).toBeDefined();
    });
  });
});
