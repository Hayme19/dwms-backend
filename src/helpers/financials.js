/**
 * financials.js — Single source of truth for DWMS financial calculations.
 *
 * BUSINESS RULES (final, as specified):
 * ───────────────────────────────────────
 *  totalApprovedDeposit  = SUM(deposits WHERE status = 'Approved')
 *                          NEVER decreases when a withdrawal happens.
 *
 *  dailyWithdrawalLimit  = totalApprovedDeposit × 20%
 *                          Based on TOTAL APPROVED DEPOSIT, not remaining deposit.
 *
 *  totalCompletedWithdraw = SUM(withdrawals WHERE status = 'Completed')
 *
 *  24-hour rolling cooldown: customer may submit only ONE withdrawal request
 *  per rolling 24-hour window (based on exact server timestamp, not calendar day).
 *
 *  Reservation: Pending + Approved (not yet Completed) withdrawals reserve funds.
 *  availableNow = dailyWithdrawalLimit - reservedAmount   (never < 0)
 */

const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// ── Per-customer financials ───────────────────────────────────────────────────
async function getCustomerFinancials(userId) {
  // Card 1: Total Approved Deposit — NEVER decreases
  const [depRow] = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApprovedDeposit = depRow?.total || 0;

  // Card 2: Total Completed Withdraw
  const [compRow] = await Withdrawal.aggregate([
    { $match: { userId, status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalCompletedWithdraw = compRow?.total || 0;

  // Card 3: Daily Withdrawal Limit = Total Approved Deposit × 20%
  const dailyWithdrawalLimit = totalApprovedDeposit * 0.20;

  // Reserved: Pending + Approved-but-not-Completed (locks portion of limit)
  const [resRow] = await Withdrawal.aggregate([
    { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = resRow?.total || 0;

  // Available right now = limit - reserved
  const availableNow = Math.max(0, dailyWithdrawalLimit - reservedAmount);

  return {
    totalApprovedDeposit,    // Card 1 — cumulative, never decreases
    totalCompletedWithdraw,  // Card 2 — completed only
    dailyWithdrawalLimit,    // Card 3 — Total Approved × 20%
    reservedAmount,          // Pending + Approved (reserved)
    availableNow             // Available right now
  };
}

// ── 24-hour rolling cooldown check ───────────────────────────────────────────
// The 24-hour window starts ONLY when a withdrawal is marked Completed.
// Pending or Approved requests do NOT start the cooldown.
async function getWithdrawalCooldown(userId) {
  // Find the most recent COMPLETED withdrawal
  const lastCompleted = await Withdrawal.findOne({
    userId,
    status: 'Completed'
  }).sort({ completedAt: -1, createdAt: -1 }).lean();

  const now = new Date();

  if (!lastCompleted) {
    return {
      canWithdraw:     true,
      lastCompletedAt: null,
      nextEligibleAt:  null,
      hoursRemaining:  0,
      minutesRemaining: 0,
      secondsRemaining: 0
    };
  }

  // Use completedAt if set, else createdAt
  const completedAt = new Date(lastCompleted.completedAt || lastCompleted.createdAt);
  const nextAt      = new Date(completedAt.getTime() + 24 * 60 * 60 * 1000);
  const msLeft      = nextAt - now;
  const canWithdraw = msLeft <= 0;

  const hoursRemaining   = canWithdraw ? 0 : Math.floor(msLeft / (1000 * 60 * 60));
  const minutesRemaining = canWithdraw ? 0 : Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  const secondsRemaining = canWithdraw ? 0 : Math.floor((msLeft % (1000 * 60)) / 1000);

  return {
    canWithdraw,
    lastCompletedAt:  lastCompleted.completedAt || lastCompleted.createdAt,
    nextEligibleAt:   canWithdraw ? null : nextAt,
    hoursRemaining,
    minutesRemaining,
    secondsRemaining
  };
}

// ── System-wide financials (admin) ───────────────────────────────────────────
async function getSystemFinancials() {
  const [depRow] = await Deposit.aggregate([
    { $match: { status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApprovedDeposit = depRow?.total || 0;

  const [compRow] = await Withdrawal.aggregate([
    { $match: { status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalCompletedWithdraw = compRow?.total || 0;

  const dailyWithdrawalLimit = totalApprovedDeposit * 0.20;

  const pendingCount  = await Withdrawal.countDocuments({ status: 'Pending' });
  const approvedCount = await Withdrawal.countDocuments({ status: 'Approved' });

  const [resRow] = await Withdrawal.aggregate([
    { $match: { status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = resRow?.total || 0;

  return {
    totalApprovedDeposit,
    totalCompletedWithdraw,
    dailyWithdrawalLimit,
    reservedAmount,
    pendingWithdrawalsCount:  pendingCount,
    approvedNotCompletedCount: approvedCount
  };
}

module.exports = { getCustomerFinancials, getWithdrawalCooldown, getSystemFinancials };
