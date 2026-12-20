'use strict';

const express = require('express');
const requireAuth = require('../../middlewares/require-auth');
const resumeController = require('../resume/resume-controller');

const router = express.Router();
router.use(requireAuth);
router.get('/', resumeController.getProfile);
router.put('/', resumeController.updateProfile);

module.exports = router;
