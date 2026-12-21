require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');

const routes = require('./routes');

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use('/api', routes);

app.use((error, req, res, next) => {
  const status = error.status || 500;
  if (status >= 500 && status !== 503) console.error(error);
  res.status(status).json({
    error: error.code === 'SQL_CONFIG_MISSING'
      ? 'Azure SQL is not configured. Add server/.env database settings.'
      : error.code === 'SQL_UNAVAILABLE'
        ? 'Azure SQL is unreachable. Verify the Azure SQL firewall and network access.'
        : (status >= 500 ? 'Internal server error' : error.message)
  });
});

module.exports = app;
