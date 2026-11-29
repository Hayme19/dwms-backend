/**
 * financials.js — Single source of truth for all DWMS financial calculations.
 *
 * FORMULA (recalculates every time):
 * ────────────────────────────────────
 *
 *   totalApprovedDeposit = SUM(deposits WHERE status = 'Approved')
 *   totalWithdraw        = SUM(withdrawals WHERE status IN ['Approved','Completed'])
 *                          ↑ Approved counts immediately so Remaining updates right away
 *
 *   netBase              = totalApprovedDeposit − totalWithdraw
 *   Remaining Deposit    = netBase ÷ 1.20
 *   Available Withdrawal = netBase − Remaining Deposit  (= netBase × 1/6)
 *
 *   Proof: Remaining = Total Approved − Available
 *          Available = Remaining × 20%
 *          R = T − R×0.20  →  R×1.20 = T  →  R = T/1.20  ✓
 *
 * Rules:
 *   - Total Approved Deposit NEVER decreases.
 *   - Approved AND Completed withdrawals both reduce Remaining immediately.
 *   - Rejected withdrawals do NOT affect any balance.
 *   - System recalculates from live DB on every API call.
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
    { $match: { userId, status: { $in: ['Approved', 'Completed'] } } },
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
    { $match: { status: { $in: ['Approved', 'Completed'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalWithdraw = witRow?.total || 0;

  return calcFinancials(totalApprovedDeposit, totalWithdraw);
}

module.exports = { getCustomerFinancials, getSystemFinancials };
