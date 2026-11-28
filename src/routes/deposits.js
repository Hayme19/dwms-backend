const express = require('express');
const router = express.Router();
const { createDeposit, getMyDeposits, getDepositSummary, getAllDeposits, reviewDeposit, completeDeposit } = require('../controllers/depositController');
const { protect, adminOnly, customerOnly } = require('../middleware/auth');
const { upload } = require('../middleware/upload');

// Customer routes
router.post('/', protect, customerOnly, upload.single('receiptImage'), createDeposit);
router.get('/my', protect, customerOnly, getMyDeposits);
router.get('/summary', protect, customerOnly, getDepositSummary);

// Admin routes
router.get('/', protect, adminOnly, getAllDeposits);
router.patch('/:id/review', protect, adminOnly, reviewDeposit);
router.patch('/:id/complete', protect, adminOnly, completeDeposit);

module.exports = router;
