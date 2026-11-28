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

    // ── Daily withdrawal limit (20% of approved deposits) ───────────────────
    const dailyLimit = totalDeposit * 0.20;

    // ── Requested / withdrawn today (Pending + Approved + Completed) ────────
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const withdrawnTodayResult = await Withdrawal.aggregate([
      {
        $match: {
          userId,
          status: { $in: ['Pending', 'Approved', 'Completed'] },
          createdAt: { $gte: startOfDay, $lte: endOfDay }
        }
      },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const withdrawnToday = withdrawnTodayResult[0]?.total || 0;
    const remaining      = Math.max(0, dailyLimit - withdrawnToday);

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
        // Customer dashboard values
        totalDeposit,          // Sum of all APPROVED deposits (never decreases)
        totalWithdraw,         // Sum of all COMPLETED withdrawals only
        // Daily limit info
        dailyLimit,
        withdrawnToday,
        remaining,
        // Pending counts
        pendingDeposits,
        pendingWithdrawals,
        // Keep backward compat key
        totalApproved: totalDeposit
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
