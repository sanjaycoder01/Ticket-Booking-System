const express = require('express');
const movieRoutes = require('./routes/movie.routes');
const theatreRoutes = require('./routes/theatre.routes');
const screenRoutes = require('./routes/screen.routes');
const showtimeRoutes = require('./routes/showtime.routes');
const errorHandler = require('./middleware/errorHandler');
const AppError = require('./utils/appError');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  return res.status(200).json({
    success: true,
    service: 'catalog-service',
    status: 'ok',
  });
});

app.use('/api/v1/movies', movieRoutes);
app.use('/api/v1/theatres', theatreRoutes);
app.use('/api/v1/screens', screenRoutes);
app.use('/api/v1/showtimes', showtimeRoutes);

app.use((req, res, next) => {
  return next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
});

app.use(errorHandler);

module.exports = app;
