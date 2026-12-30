const request = require('supertest');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-catalog-service';
process.env.JWT_ISSUER = 'identity-service';

const app = require('../src/app');
const { Movie } = require('../src/models/movie.model');
const { Theatre } = require('../src/models/theatre.model');
const { Screen } = require('../src/models/screen.model');
const { Showtime } = require('../src/models/showtime.model');

const MOVIE_ID = '650000000000000000000001';
const THEATRE_ID = '650000000000000000000002';
const SCREEN_ID = '650000000000000000000003';
const SHOWTIME_ID = '650000000000000000000004';

function makeToken(role = 'ADMIN', issuer = 'identity-service') {
  return jwt.sign({ sub: '507f1f77bcf86cd799439011', role }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    issuer,
    expiresIn: 3600,
  });
}

function mockLeanQuery(value) {
  return {
    lean: async () => value,
    select: () => ({ lean: async () => value }),
    sort: () => ({ lean: async () => value }),
    populate: function populate() {
      return this;
    },
  };
}

const publishedMovie = {
  _id: MOVIE_ID,
  title: 'Avengers: Endgame',
  slug: 'avengers-endgame',
  durationMinutes: 180,
  status: 'PUBLISHED',
};

const activeTheatre = {
  _id: THEATRE_ID,
  name: 'PVR Orion Mall',
  slug: 'pvr-orion-mall',
  city: 'Bengaluru',
  status: 'ACTIVE',
};

const activeScreen = {
  _id: SCREEN_ID,
  theatreId: THEATRE_ID,
  name: 'Screen 1',
  screenType: 'IMAX',
  totalSeats: 2,
  seatLayout: { rows: 1, columns: 2 },
  seats: [
    { seatNumber: 'A1', row: 'A', column: 1, category: 'SILVER', isActive: true },
    { seatNumber: 'A2', row: 'A', column: 2, category: 'GOLD', isActive: true },
  ],
  status: 'ACTIVE',
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Catalog Service API', () => {
  describe('GET /health', () => {
    it('returns 200 ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        service: 'catalog-service',
        status: 'ok',
      });
    });
  });

  describe('RBAC & JWT verification', () => {
    it('returns 401 without token, 401 on wrong issuer, and 403 for CUSTOMER', async () => {
      const noToken = await request(app).post('/api/v1/movies').send({});
      expect(noToken.status).toBe(401);

      const wrongIssuer = await request(app)
        .post('/api/v1/movies')
        .set('Authorization', `Bearer ${makeToken('ADMIN', 'other-service')}`)
        .send({});
      expect(wrongIssuer.status).toBe(401);

      const customer = await request(app)
        .post('/api/v1/movies')
        .set('Authorization', `Bearer ${makeToken('CUSTOMER')}`)
        .send({});
      expect(customer.status).toBe(403);
    });

    it('returns 500 (not 401) if JWT_SECRET configuration is missing', async () => {
      const originalSecret = process.env.JWT_SECRET;
      delete process.env.JWT_SECRET;
      try {
        const res = await request(app)
          .post('/api/v1/movies')
          .set('Authorization', 'Bearer some.jwt.token')
          .send({});
        expect(res.status).toBe(500);
      } finally {
        process.env.JWT_SECRET = originalSecret;
      }
    });
  });

  describe('Movies API', () => {
    it('creates a movie as ADMIN and normalizes genres/languages', async () => {
      const createSpy = jest.spyOn(Movie, 'create').mockImplementation(async (data) => ({
        _id: MOVIE_ID,
        ...data,
      }));

      const res = await request(app)
        .post('/api/v1/movies')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          title: 'Avengers: Endgame',
          slug: 'avengers-endgame',
          synopsis: 'Restore the universe.',
          durationMinutes: 181,
          genres: ['action', 'ACTION', 'sci_fi'],
          languages: ['english', 'hindi'],
          certification: 'UA',
          releaseDate: '2019-04-26T00:00:00Z',
          status: 'PUBLISHED',
        });

      expect(res.status).toBe(201);
      expect(createSpy.mock.calls[0][0].genres).toEqual(['ACTION', 'SCI_FI']);
      expect(createSpy.mock.calls[0][0].languages).toEqual(['ENGLISH', 'HINDI']);
    });

    it('returns 409 on duplicate movie slug', async () => {
      jest.spyOn(Movie, 'create').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));

      const res = await request(app)
        .post('/api/v1/movies')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          title: 'Dup',
          slug: 'avengers-endgame',
          synopsis: 'Test',
          durationMinutes: 100,
          genres: ['ACTION'],
          languages: ['ENGLISH'],
          certification: 'UA',
          releaseDate: '2025-01-01',
        });

      expect(res.status).toBe(409);
    });

    it('defaults public GET /api/v1/movies to PUBLISHED movies', async () => {
      const findSpy = jest.spyOn(Movie, 'find').mockReturnValue(mockLeanQuery([publishedMovie]));

      const res = await request(app).get('/api/v1/movies?genre=action&search=Avengers');
      expect(res.status).toBe(200);
      expect(findSpy).toHaveBeenCalledWith({
        status: 'PUBLISHED',
        genres: 'ACTION',
        title: { $regex: 'Avengers', $options: 'i' },
      });
    });

    it('returns 400 for invalid movie ID (including 12-char non-hex) and 404 when missing', async () => {
      const invalid = await request(app).get('/api/v1/movies/not-an-id');
      expect(invalid.status).toBe(400);

      const twelveChar = await request(app).get('/api/v1/movies/abcdefghijkl');
      expect(twelveChar.status).toBe(400);

      jest.spyOn(Movie, 'findById').mockReturnValue(mockLeanQuery(null));
      const missing = await request(app).get(`/api/v1/movies/${MOVIE_ID}`);
      expect(missing.status).toBe(404);
    });

    it('rejects duplicate array query params with 400 instead of 500', async () => {
      const dupGenre = await request(app).get('/api/v1/movies?genre=ACTION&genre=DRAMA');
      expect(dupGenre.status).toBe(400);

      const dupCity = await request(app).get('/api/v1/theatres?city=Bengaluru&city=Mumbai');
      expect(dupCity.status).toBe(400);

      const dupDate = await request(app).get('/api/v1/showtimes?date=2027-01-10&date=2027-01-11');
      expect(dupDate.status).toBe(400);
    });

    it('blocks non-public status filters and draft movie access for non-admins', async () => {
      const draftListPublic = await request(app).get('/api/v1/movies?status=DRAFT');
      expect(draftListPublic.status).toBe(403);

      const draftListCustomer = await request(app)
        .get('/api/v1/movies?status=DRAFT')
        .set('Authorization', `Bearer ${makeToken('CUSTOMER')}`);
      expect(draftListCustomer.status).toBe(403);

      jest.spyOn(Movie, 'find').mockReturnValue(mockLeanQuery([]));
      const draftListAdmin = await request(app)
        .get('/api/v1/movies?status=DRAFT')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`);
      expect(draftListAdmin.status).toBe(200);

      jest
        .spyOn(Movie, 'findById')
        .mockReturnValue(mockLeanQuery({ ...publishedMovie, status: 'DRAFT' }));
      const draftByIdPublic = await request(app).get(`/api/v1/movies/${MOVIE_ID}`);
      expect(draftByIdPublic.status).toBe(404);

      const draftByIdAdmin = await request(app)
        .get(`/api/v1/movies/${MOVIE_ID}`)
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`);
      expect(draftByIdAdmin.status).toBe(200);

      const inactiveTheatresPublic = await request(app).get('/api/v1/theatres?status=INACTIVE');
      expect(inactiveTheatresPublic.status).toBe(403);

      const cancelledShowsPublic = await request(app).get('/api/v1/showtimes?status=CANCELLED');
      expect(cancelledShowsPublic.status).toBe(403);
    });
  });

  describe('Screens API & validation', () => {
    it('rejects creating a screen on missing or inactive theatre', async () => {
      jest.spyOn(Theatre, 'findById').mockReturnValueOnce(mockLeanQuery(null));
      const missing = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          seatLayout: { rows: 1, columns: 2 },
          seats: activeScreen.seats,
        });
      expect(missing.status).toBe(404);

      jest
        .spyOn(Theatre, 'findById')
        .mockReturnValueOnce(mockLeanQuery({ ...activeTheatre, status: 'INACTIVE' }));
      const inactive = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          seatLayout: { rows: 1, columns: 2 },
          seats: activeScreen.seats,
        });
      expect(inactive.status).toBe(400);
    });

    it('rejects duplicate seatNumber, out-of-bounds column, and mismatched totalSeats', async () => {
      jest.spyOn(Theatre, 'findById').mockReturnValue(mockLeanQuery(activeTheatre));

      const dupSeat = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          seatLayout: { rows: 1, columns: 2 },
          seats: [
            { seatNumber: 'A1', row: 'A', column: 1, category: 'SILVER' },
            { seatNumber: 'a1', row: 'A', column: 2, category: 'SILVER' },
          ],
        });
      expect(dupSeat.status).toBe(400);

      const badCol = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          seatLayout: { rows: 1, columns: 2 },
          seats: [{ seatNumber: 'A3', row: 'A', column: 3, category: 'SILVER' }],
        });
      expect(badCol.status).toBe(400);

      const badTotal = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          totalSeats: 10,
          seatLayout: { rows: 1, columns: 2 },
          seats: activeScreen.seats,
        });
      expect(badTotal.status).toBe(400);
    });

    it('creates a valid screen and computes totalSeats', async () => {
      jest.spyOn(Theatre, 'findById').mockReturnValue(mockLeanQuery(activeTheatre));
      const createSpy = jest.spyOn(Screen, 'create').mockImplementation(async (data) => ({
        _id: SCREEN_ID,
        ...data,
      }));

      const res = await request(app)
        .post('/api/v1/screens')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          theatreId: THEATRE_ID,
          name: 'Screen 1',
          screenType: 'IMAX',
          seatLayout: { rows: 1, columns: 2 },
          seats: activeScreen.seats,
        });

      expect(res.status).toBe(201);
      expect(createSpy.mock.calls[0][0].totalSeats).toBe(2);
    });
  });

  describe('Showtimes API & business rules', () => {
    const validPayload = {
      movieId: MOVIE_ID,
      screenId: SCREEN_ID,
      startTime: '2027-01-10T13:00:00Z',
      endTime: '2027-01-10T16:15:00Z',
      timezone: 'Asia/Kolkata',
      pricing: [
        { category: 'SILVER', pricePaise: 15000, currency: 'INR' },
        { category: 'GOLD', pricePaise: 20000, currency: 'INR' },
      ],
    };

    beforeEach(() => {
      jest.spyOn(Movie, 'findById').mockReturnValue(mockLeanQuery(publishedMovie));
      jest.spyOn(Screen, 'findById').mockReturnValue(mockLeanQuery(activeScreen));
      jest.spyOn(Theatre, 'findById').mockReturnValue(mockLeanQuery(activeTheatre));
      jest.spyOn(Showtime, 'exists').mockResolvedValue(null);
      jest.spyOn(Showtime, 'create').mockImplementation(async (data) => ({
        _id: SHOWTIME_ID,
        ...data,
      }));
    });

    it('creates a valid showtime as ADMIN', async () => {
      const res = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send(validPayload);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('SCHEDULED');
    });

    it('rejects unpublished movie, inactive screen, and inactive theatre', async () => {
      Movie.findById.mockReturnValueOnce(mockLeanQuery({ ...publishedMovie, status: 'DRAFT' }));
      const draftMovie = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send(validPayload);
      expect(draftMovie.status).toBe(400);

      Screen.findById.mockReturnValueOnce(mockLeanQuery({ ...activeScreen, status: 'INACTIVE' }));
      const inactiveScreen = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send(validPayload);
      expect(inactiveScreen.status).toBe(400);

      Theatre.findById.mockReturnValueOnce(mockLeanQuery({ ...activeTheatre, status: 'INACTIVE' }));
      const inactiveTheatre = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send(validPayload);
      expect(inactiveTheatre.status).toBe(400);
    });

    it('rejects invalid time window or window shorter than movie duration', async () => {
      const reversed = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({ ...validPayload, endTime: '2027-01-10T12:00:00Z' });
      expect(reversed.status).toBe(400);

      const tooShort = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({ ...validPayload, endTime: '2027-01-10T14:00:00Z' });
      expect(tooShort.status).toBe(400);
    });

    it('rejects overlapping showtime with 409 Conflict', async () => {
      Showtime.exists.mockResolvedValue({ _id: 'existing' });

      const res = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send(validPayload);

      expect(res.status).toBe(409);
    });

    it('rejects unknown, missing, duplicate, or non-integer pricing categories', async () => {
      const unknownCat = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          ...validPayload,
          pricing: [
            ...validPayload.pricing,
            { category: 'PREMIUM', pricePaise: 30000, currency: 'INR' },
          ],
        });
      expect(unknownCat.status).toBe(400);

      const missingCat = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          ...validPayload,
          pricing: [{ category: 'SILVER', pricePaise: 15000, currency: 'INR' }],
        });
      expect(missingCat.status).toBe(400);

      const floatPrice = await request(app)
        .post('/api/v1/showtimes')
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`)
        .send({
          ...validPayload,
          pricing: [
            { category: 'SILVER', pricePaise: 150.5, currency: 'INR' },
            { category: 'GOLD', pricePaise: 20000, currency: 'INR' },
          ],
        });
      expect(floatPrice.status).toBe(400);
    });

    it('uses Query (Showtime.find) for direct movieId and screenId lookups', async () => {
      const findSpy = jest.spyOn(Showtime, 'find').mockReturnValue(mockLeanQuery([]));
      const aggSpy = jest.spyOn(Showtime, 'aggregate').mockResolvedValue([]);

      const byMovie = await request(app).get(`/api/v1/showtimes?movieId=${MOVIE_ID}`);
      expect(byMovie.status).toBe(200);
      expect(findSpy).toHaveBeenCalledWith({ status: 'SCHEDULED', movieId: MOVIE_ID });
      expect(aggSpy).not.toHaveBeenCalled();

      const byScreen = await request(app).get(`/api/v1/showtimes?screenId=${SCREEN_ID}`);
      expect(byScreen.status).toBe(200);
      expect(findSpy).toHaveBeenCalledWith({ status: 'SCHEDULED', screenId: SCREEN_ID });
      expect(aggSpy).not.toHaveBeenCalled();
    });

    it('uses Aggregation pipeline for GET /api/v1/showtimes?city=&date=', async () => {
      const aggSpy = jest.spyOn(Showtime, 'aggregate').mockResolvedValue([]);

      const res = await request(app).get('/api/v1/showtimes?city=Bengaluru&date=2027-01-10');
      expect(res.status).toBe(200);
      expect(aggSpy).toHaveBeenCalledTimes(1);

      const pipeline = aggSpy.mock.calls[0][0];
      expect(pipeline[0]).toEqual({
        $match: {
          status: 'SCHEDULED',
          startTime: {
            $gte: new Date('2027-01-10T00:00:00.000Z'),
            $lt: new Date('2027-01-11T00:00:00.000Z'),
          },
        },
      });
      const lookups = pipeline.filter((stage) => stage.$lookup).map((s) => s.$lookup.from);
      expect(lookups).toEqual(['screens', 'theatres', 'movies']);
      // Public aggregation must exclude unpublished movies.
      expect(pipeline).toEqual(
        expect.arrayContaining([{ $match: { 'movie.status': 'PUBLISHED' } }])
      );
    });

    it('rejects invalid date format or impossible calendar date with 400', async () => {
      const badFormat = await request(app).get('/api/v1/showtimes?date=10-01-2027');
      expect(badFormat.status).toBe(400);

      const impossibleDate = await request(app).get('/api/v1/showtimes?date=2027-02-31');
      expect(impossibleDate.status).toBe(400);
    });

    it('uses Aggregation pipeline for GET /api/v1/movies/:id/showtimes?city= and hides missing/draft movie', async () => {
      Movie.findById.mockReturnValueOnce(mockLeanQuery(null));
      const missing = await request(app).get(`/api/v1/movies/${MOVIE_ID}/showtimes?city=Bengaluru`);
      expect(missing.status).toBe(404);

      Movie.findById.mockReturnValueOnce(mockLeanQuery({ _id: MOVIE_ID, status: 'DRAFT' }));
      const draft = await request(app).get(`/api/v1/movies/${MOVIE_ID}/showtimes?city=Bengaluru`);
      expect(draft.status).toBe(404);

      const aggSpy = jest.spyOn(Showtime, 'aggregate').mockResolvedValue([]);
      const res = await request(app).get(`/api/v1/movies/${MOVIE_ID}/showtimes?city=Bengaluru`);
      expect(res.status).toBe(200);
      expect(aggSpy).toHaveBeenCalledTimes(1);

      const pipeline = aggSpy.mock.calls[0][0];
      expect(pipeline[0].$match.movieId.toString()).toBe(MOVIE_ID);
      expect(pipeline[0].$match.status).toBe('SCHEDULED');
      const lookups = pipeline.filter((stage) => stage.$lookup).map((s) => s.$lookup.from);
      expect(lookups).toEqual(['screens', 'theatres', 'movies']);
    });

    it('cancels a scheduled showtime atomically and rejects double-cancel with 409', async () => {
      const findOneAndUpdateSpy = jest
        .spyOn(Showtime, 'findOneAndUpdate')
        .mockResolvedValueOnce({ _id: SHOWTIME_ID, status: 'CANCELLED' })
        .mockResolvedValueOnce(null);
      jest.spyOn(Showtime, 'exists').mockResolvedValueOnce({ _id: SHOWTIME_ID });

      const first = await request(app)
        .patch(`/api/v1/showtimes/${SHOWTIME_ID}/cancel`)
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`);
      expect(first.status).toBe(200);
      expect(findOneAndUpdateSpy).toHaveBeenCalledWith(
        { _id: SHOWTIME_ID, status: 'SCHEDULED' },
        { $set: { status: 'CANCELLED' } },
        { new: true }
      );

      const second = await request(app)
        .patch(`/api/v1/showtimes/${SHOWTIME_ID}/cancel`)
        .set('Authorization', `Bearer ${makeToken('ADMIN')}`);
      expect(second.status).toBe(409);
    });
  });
});
