'use strict';

const express = require('express');
const { sequelize } = require('../models');

const router = express.Router();

router.get('/', async (request, response) => {
  try {
    await sequelize.authenticate();
    return response.status(200).json({ status: 'ok', database: 'connected' });
  } catch (error) {
    return response.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

module.exports = router;
