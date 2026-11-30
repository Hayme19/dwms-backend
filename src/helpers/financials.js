/**
 * financials.js — Single source of truth for DWMS financial calculations.
 *
 * BUSINESS RULES (allowance-based, as specified):
 * ───────────────────────────────────────────────
 *  totalApprovedDeposit = SUM(deposits WHERE status='Approved')
 *
 *  directAllowance   = SUM(AllowanceLedger WHERE customerId & type='DIRECT_DEPOSIT' & status='ACTIVE')
 *  invitationAllowance = SUM(AllowanceLedger WHERE customerId & type='INVITATION' & status='ACTIVE')
 *  totalAllowance    = directAllowance + invitationAllowance
 *
 *  reserved          = SUM(withdrawals WHERE status IN ['Pending','Approved'])
 *  completed         = SUM(withdrawals WHERE status='Completed')
 *
 *  availableNow      = MAX(0, totalAllowance - reserved - completed)
 *
 *  Withdrawal lock: starts when a withdrawal REQUEST is submitted.
 *  Stored in the WithdrawalLock collection (one doc per user).
 */

const Deposit         = require('../models/Deposit');
const Withdrawal      = require('../models/Withdrawal');
const AllowanceLedger = require('../models/AllowanceLedger');
const WithdrawalLock  = require('../models/WithdrawalLock');

// ── Per-customer financials ───────────────────────────────────────────────────
async function getCustomerFinancials(userId) {
  // Card 1: Total Approved Deposit — cumulative, never decreases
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

  // Reserved: Pending + Approved-but-not-Completed
  const [resRow] = await Withdrawal.aggregate([
    { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = resRow?.total || 0;

  // AllowanceLedger entries (new system — may be empty for old deposits)
  const [dirRow] = await AllowanceLedger.aggregate([
    { $match: { customerId: userId, type: 'DIRECT_DEPOSIT', status: 'ACTIVE' } },
    { $group: { _id: null, total: { $sum: '$allowanceAmount' } } }
  ]);
  const directAllowanceLedger = dirRow?.total || 0;

  const [invRow] = await AllowanceLedger.aggregate([
    { $match: { customerId: userId, type: 'INVITATION', status: 'ACTIVE' } },
    { $group: { _id: null, total: { $sum: '$allowanceAmount' } } }
  ]);
  const invitationAllowance = invRow?.total || 0;

  // ── FALLBACK: if AllowanceLedger is empty, use deposit-based 20% directly ──
  // This ensures existing customers (approved before ledger was introduced)
  // still see correct Daily Withdrawal Limit and Available Right Now.
  const depositBased20 = totalApprovedDeposit * 0.20;
  const directAllowance = directAllowanceLedger > 0
    ? directAllowanceLedger
    : depositBased20;

  const totalAllowance = directAllowance + invitationAllowance;

  // Daily Withdrawal Limit = Total Approved Deposit × 20% (always deposit-based)
  const dailyWithdrawalLimit = depositBased20;

  // Available Right Now = limit - reserved - completed (never negative)
  // Reserved cannot exceed the limit — cap it
  const effectiveReserved = Math.min(reservedAmount, dailyWithdrawalLimit);
  const availableNow = Math.max(
    0,
    dailyWithdrawalLimit + invitationAllowance - effectiveReserved - totalCompletedWithdraw
  );

  return {
    totalApprovedDeposit,
    directAllowance,
    invitationAllowance,
    totalAllowance,
    dailyWithdrawalLimit,   // always Total Approved × 20%
    reservedAmount,
    totalCompletedWithdraw,
    availableNow
  };
}

// ── Withdrawal lock status ────────────────────────────────────────────────────
// The lock starts when a withdrawal REQUEST is submitted.
// Stored in WithdrawalLock collection (one document per user).
async function getWithdrawalLockStatus(userId) {
  const lock = await WithdrawalLock.findOne({ userId }).lean();
  const now  = new Date();

  if (!lock || lock.lockUntil <= now) {
    return {
      canWithdraw:      true,
      lockedAt:         null,
      lockUntil:        null,
      hoursRemaining:   0,
      minutesRemaining: 0,
      secondsRemaining: 0,
      nextEligibleAt:   null
    };
  }

  const msLeft           = lock.lockUntil - now;
  const hoursRemaining   = Math.floor(msLeft / (1000 * 60 * 60));
  const minutesRemaining = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  const secondsRemaining = Math.floor((msLeft % (1000 * 60)) / 1000);

  return {
    canWithdraw:      false,
    lockedAt:         lock.lockedAt,
    lockUntil:        lock.lockUntil,
    nextEligibleAt:   lock.lockUntil,
    hoursRemaining,
    minutesRemaining,
    secondsRemaining
  };
}

// Backward-compat alias: existing callers that import getWithdrawalCooldown still work
const getWithdrawalCooldown = getWithdrawalLockStatus;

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

  // Approved-but-not-completed withdrawal amount
  const [approvedAmtRow] = await Withdrawal.aggregate([
    { $match: { status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const approvedNotCompletedAmount = approvedAmtRow?.total || 0;

  // System-wide AllowanceLedger sums (all statuses)
  const [dirRow] = await AllowanceLedger.aggregate([
    { $match: { type: 'DIRECT_DEPOSIT' } },
    { $group: { _id: null, total: { $sum: '$allowanceAmount' } } }
  ]);
  const totalDirectAllowanceGenerated = dirRow?.total || 0;

  const [invRow] = await AllowanceLedger.aggregate([
    { $match: { type: 'INVITATION' } },
    { $group: { _id: null, total: { $sum: '$allowanceAmount' } } }
  ]);
  const totalInvitationAllowanceGenerated = invRow?.total || 0;

  const totalAllowanceGenerated = totalDirectAllowanceGenerated + totalInvitationAllowanceGenerated;

  return {
    totalApprovedDeposit,
    totalCompletedWithdraw,
    dailyWithdrawalLimit,
    reservedAmount,
    pendingWithdrawalsCount:          pendingCount,
    approvedNotCompletedCount:        approvedCount,
    approvedNotCompletedAmount,
    totalDirectAllowanceGenerated,
    totalInvitationAllowanceGenerated,
    totalAllowanceGenerated
  };
}

module.exports = {
  getCustomerFinancials,
  getWithdrawalLockStatus,
  getWithdrawalCooldown,
  getSystemFinancials
};
