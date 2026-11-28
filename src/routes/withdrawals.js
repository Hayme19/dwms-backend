const express = require('express');
const router = express.Router();
const { getDailyLimit, createWithdrawal, getMyWithdrawals, getAllWithdrawals, reviewWithdrawal, completeWithdrawal } = require('../controllers/withdrawalController');
const { protect, adminOnly, customerOnly } = require('../middleware/auth');

// Customer routes
router.get('/limit', protect, customerOnly, getDailyLimit);
router.post('/', protect, customerOnly, createWithdrawal);
router.get('/my', protect, customerOnly, getMyWithdrawals);

// Admin routes
router.get('/', protect, adminOnly, getAllWithdrawals);
router.patch('/:id/review', protect, adminOnly, reviewWithdrawal);
router.patch('/:id/complete', protect, adminOnly, completeWithdrawal);

module.exports = router;
