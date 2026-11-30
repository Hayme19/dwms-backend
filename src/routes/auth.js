const express = require('express');
const router  = express.Router();
const { registerCustomer, registerAdmin, login, logout, getMe, changePassword } = require('../controllers/authController');
const { protect } = require('../middleware/auth');

router.post('/register/customer', registerCustomer);
router.post('/register/admin',    registerAdmin);
router.post('/login',             login);
router.post('/logout',            protect, logout);
router.get('/me',                 protect, getMe);
router.post('/change-password',   protect, changePassword);

module.exports = router;
