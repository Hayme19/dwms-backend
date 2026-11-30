const express = require('express');
const router = express.Router();
const { getTransactionHistory, getCustomerDashboard, getInvitationCode, getAllowances } = require('../controllers/userController');
const { protect, customerOnly } = require('../middleware/auth');

router.get('/dashboard', protect, customerOnly, getCustomerDashboard);
router.get('/transactions', protect, customerOnly, getTransactionHistory);
router.get('/invitation-code', protect, customerOnly, getInvitationCode);
router.get('/allowances', protect, customerOnly, getAllowances);

module.exports = router;
