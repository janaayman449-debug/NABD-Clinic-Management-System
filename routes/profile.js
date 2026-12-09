const express = require('express');
const authController = require('../controllers/authController');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin);
router.get('/', authController.showProfile);
router.post('/', authController.updateProfile);
router.post('/password', authController.changePassword);

module.exports = router;
