'use strict';

const express = require('express');
const requireAuth = require('../../middlewares/require-auth');
const controller = require('./application-controller');

const router = express.Router();
router.use(requireAuth);
router.get('/', controller.list);

module.exports = router;
