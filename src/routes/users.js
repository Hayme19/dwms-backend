const express = require('express');
const router = express.Router();
const { getTransactionHistory, getCustomerDashboard } = require('../controllers/userController');
const { protect, customerOnly } = require('../middleware/auth');

router.get('/dashboard', protect, customerOnly, getCustomerDashboard);
router.get('/transactions', protect, customerOnly, getTransactionHistory);

module.exports = router;
