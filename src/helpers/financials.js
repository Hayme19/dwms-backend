/**
 * financials.js — Single source of truth for all DWMS financial calculations.
 *
 * NEW FORMULA (as required):
 * ──────────────────────────
 *
 *   totalApprovedDeposit  = SUM(deposits WHERE status = 'Approved')
 *   totalWithdraw         = SUM(withdrawals WHERE status = 'Completed')
 *
 *   Relationship between Remaining and Available:
 *     Remaining Deposit   = Total Approved Deposit  -  Available Withdrawal
 *     Available Withdrawal = Remaining Deposit × 20%
 *
 *   Solving algebraically:
 *     Let R = Remaining Deposit
 *     Let A = Available Withdrawal = R × 0.20
 *     Let T = totalApprovedDeposit
 *
 *     R = T - A  =  T - R × 0.20
 *     R + R × 0.20  =  T
 *     R × 1.20  =  T
 *     R  =  T ÷ 1.20
 *     A  =  T  -  R  =  T - (T ÷ 1.20)
 *
 *   This formula recalculates EVERY time a withdrawal is made —
 *   the new totalApprovedDeposit = original approved - completed withdrawals,
 *   so both Remaining and Available update automatically.
 *
 * Rules:
 *   - Total Approved Deposit NEVER decreases due to a withdrawal.
 *   - Total Withdraw = only Completed withdrawals.
 *   - Remaining and Available are ALWAYS recalculated from live DB values.
 *   - No hardcoded values, no reserved amounts.
 */

const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// ── Core formula ──────────────────────────────────────────────────────────────
function calcFinancials(totalApprovedDeposit, totalWithdraw) {
  // Net base = approved deposits minus already-completed withdrawals
  const netBase = Math.max(0, totalApprovedDeposit - totalWithdraw);

  // Remaining Deposit  = netBase ÷ 1.20
  const remainingDeposit = netBase / 1.20;

  // Available Withdrawal = netBase - remainingDeposit = netBase × (1 - 1/1.20)
  const availableWithdrawal = netBase - remainingDeposit;
  // Equivalent: availableWithdrawal = netBase / 6  (since 1 - 1/1.2 = 1/6)

  return {
    totalApprovedDeposit,          // Card 1 — never decreases
    totalWithdraw,                 // Card 2 — completed withdrawals only
    remainingDeposit:   Math.round(remainingDeposit   * 100) / 100,
    availableWithdrawal: Math.round(availableWithdrawal * 100) / 100
  };
}

// ── Per-customer financials ───────────────────────────────────────────────────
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

  return calcFinancials(totalApprovedDeposit, totalWithdraw);
}

// ── System-wide financials (admin — all customers) ───────────────────────────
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

  return calcFinancials(totalApprovedDeposit, totalWithdraw);
}

module.exports = { getCustomerFinancials, getSystemFinancials };
