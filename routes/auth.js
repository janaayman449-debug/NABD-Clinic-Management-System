const express = require('express');
const authController = require('../controllers/authController');
const { requireGuest, requireLogin } = require('../middleware/auth');
const { loginLimiter } = require('../middleware/rateLimit');

const router = express.Router();

router.get('/login', requireGuest, authController.showLogin);
router.post('/login', requireGuest, loginLimiter, authController.login);
router.get('/register', requireGuest, authController.showRegister);
router.post('/register', requireGuest, authController.register);
router.post('/logout', requireLogin, authController.logout);

router.get('/forgot-password', requireGuest, authController.showForgotPassword);
router.post('/forgot-password', requireGuest, authController.forgotPassword);
router.get('/reset-password/:token', requireGuest, authController.showResetPassword);
router.post('/reset-password', requireGuest, authController.resetPassword);

module.exports = router;
