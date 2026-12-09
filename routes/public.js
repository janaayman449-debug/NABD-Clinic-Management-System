const express = require('express');
const publicController = require('../controllers/publicController');

const router = express.Router();

router.get('/', publicController.landing);
router.get('/doctors', publicController.doctors);

module.exports = router;
