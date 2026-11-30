const express = require('express');
const router = express.Router();
const { getDashboard, getCustomers, getCustomerTransactions, getAuditLogs, getAllowancesAdmin, migrateAllowances } = require('../controllers/adminController');
const { protect, adminOnly } = require('../middleware/auth');

router.get('/dashboard', protect, adminOnly, getDashboard);
router.get('/customers', protect, adminOnly, getCustomers);
router.get('/customers/:id/transactions', protect, adminOnly, getCustomerTransactions);
router.get('/audit-logs', protect, adminOnly, getAuditLogs);
router.get('/allowances', protect, adminOnly, getAllowancesAdmin);
router.post('/migrate-allowances', protect, adminOnly, migrateAllowances);

module.exports = router;
