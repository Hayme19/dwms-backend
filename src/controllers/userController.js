const Deposit = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    // ── Total approved deposits (historical — NEVER decreases) ──────────────
    const depositResult = await Deposit.aggregate([
      { $match: { userId, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalDeposit = depositResult[0]?.total || 0;

    // ── Total COMPLETED withdrawals only ────────────────────────────────────
    const completedWithdrawalResult = await Withdrawal.aggregate([
      { $match: { userId, status: 'Completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalWithdraw = completedWithdrawalResult[0]?.total || 0;

    // ── Remaining deposit = approved − completed ─────────────────────────────
    const remainingDeposit = Math.max(0, totalDeposit - totalWithdraw);

    // ── Max withdrawal = 20% of remaining deposit ────────────────────────────
    const maxWithdrawal = remainingDeposit * 0.20;

    // ── Reserved = Pending + Approved (not yet Completed) ───────────────────
    const reservedResult = await Withdrawal.aggregate([
      { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const reservedAmount = reservedResult[0]?.total || 0;

    // ── Available right now ──────────────────────────────────────────────────
    const availableNow = Math.max(0, maxWithdrawal - reservedAmount);

    // Keep old keys for backward compat
    const dailyLimit     = maxWithdrawal;
    const withdrawnToday = reservedAmount;
    const remaining      = availableNow;

    // ── Pending counts ───────────────────────────────────────────────────────
    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    // ── Recent 8 transactions ────────────────────────────────────────────────
    const recentDeposits    = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWithdrawals = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);

    const recentTransactions = [
      ...recentDeposits.map(d    => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWithdrawals.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    res.json({
      success: true,
      summary: {
        // Customer totals
        totalDeposit,          // SUM of Approved deposits (never decreases)
        totalWithdraw,         // SUM of Completed withdrawals only
        // Remaining & withdrawal limit
        remainingDeposit,      // totalDeposit − totalWithdraw
        maxWithdrawal,         // remainingDeposit × 20%
        reservedAmount,        // Pending + Approved (not yet completed)
        availableNow,          // maxWithdrawal − reservedAmount
        // Keep backward compat keys
        dailyLimit,
        withdrawnToday,
        remaining,
        totalApproved: totalDeposit,
        // Pending counts
        pendingDeposits,
        pendingWithdrawals
      },
      recentTransactions
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/users/transactions ──────────────────────────────────────────────
const getTransactionHistory = async (req, res) => {
  try {
    const { type, status } = req.query;

    let deposits    = [];
    let withdrawals = [];

    if (!type || type === 'deposit') {
      const depositFilter = { userId: req.user._id };
      if (status) depositFilter.status = status;
      deposits = await Deposit.find(depositFilter).sort({ createdAt: -1 });
    }

    if (!type || type === 'withdrawal') {
      const withdrawalFilter = { userId: req.user._id };
      if (status) withdrawalFilter.status = status;
      withdrawals = await Withdrawal.find(withdrawalFilter).sort({ createdAt: -1 });
    }

    const all = [
      ...deposits.map(d    => ({ ...d.toObject(), txType: 'deposit' })),
      ...withdrawals.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ success: true, transactions: all });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getTransactionHistory, getCustomerDashboard };
