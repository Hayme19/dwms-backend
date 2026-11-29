/**
 * financials.js
 * Single source of truth for all financial calculations in DWMS.
 *
 * FORMULAS
 * ─────────
 *  totalApprovedDeposit  = SUM(deposits WHERE status='Approved')
 *  totalWithdraw         = SUM(withdrawals WHERE status='Completed')
 *  remainingDeposit      = totalApprovedDeposit - totalWithdraw          (never < 0)
 *  availableWithdrawal   = remainingDeposit × 20%
 *
 * WITHDRAWAL VALIDATION
 * ──────────────────────
 *  reservedAmount        = SUM(withdrawals WHERE status IN ['Pending','Approved'])
 *                          (not-yet-completed requests lock part of the limit)
 *  allowedNow            = availableWithdrawal - reservedAmount          (never < 0)
 *
 * Total Approved Deposit NEVER decreases when a withdrawal happens.
 * Only Completed withdrawals count toward totalWithdraw.
 */

const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// ── Per-customer summary ──────────────────────────────────────────────────────
async function getCustomerFinancials(userId) {
  const [depRow] = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApprovedDeposit = depRow?.total || 0;

  const [witRow] = await Withdrawal.aggregate([
    { $match: { userId, status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalWithdraw = witRow?.total || 0;

  const remainingDeposit    = Math.max(0, totalApprovedDeposit - totalWithdraw);
  const availableWithdrawal = remainingDeposit * 0.20;

  // reserved = Pending + Approved-but-not-Completed withdrawals
  const [resRow] = await Withdrawal.aggregate([
    { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = resRow?.total || 0;

  // allowedNow: how much the customer can actually request right now
  const allowedNow = Math.max(0, availableWithdrawal - reservedAmount);

  return {
    totalApprovedDeposit,  // Card 1
    totalWithdraw,         // Card 2
    remainingDeposit,      // Card 3
    availableWithdrawal,   // Card 4
    reservedAmount,
    allowedNow
  };
}

// ── System-wide summary (all customers — admin view) ─────────────────────────
async function getSystemFinancials() {
  const [depRow] = await Deposit.aggregate([
    { $match: { status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApprovedDeposit = depRow?.total || 0;

  const [witRow] = await Withdrawal.aggregate([
    { $match: { status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalWithdraw = witRow?.total || 0;

  const remainingDeposit    = Math.max(0, totalApprovedDeposit - totalWithdraw);
  const availableWithdrawal = remainingDeposit * 0.20;

  return {
    totalApprovedDeposit,  // Card 1
    totalWithdraw,         // Card 2
    remainingDeposit,      // Card 3
    availableWithdrawal    // Card 4
  };
}

module.exports = { getCustomerFinancials, getSystemFinancials };
