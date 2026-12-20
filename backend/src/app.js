'use strict';

const cors = require('cors');
const express = require('express');
const healthRouter = require('./routes/health');

const app = express();

app.disable('x-powered-by');
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use('/api/health', healthRouter);

app.use((request, response) => {
  response.status(404).json({ status: 'error', message: 'Not found' });
});

app.use((error, request, response, next) => {
  if (process.env.NODE_ENV === 'development') {
    console.error('Request failed:', error.name || 'UnknownError');
  }
  response.status(500).json({ status: 'error', message: 'Internal server error' });
});

module.exports = app;
