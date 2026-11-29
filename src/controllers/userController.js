const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    // ── Step 1: Total approved deposits (never decreases) ───────────────────
    const depResult = await Deposit.aggregate([
      { $match: { userId, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalDeposit = depResult[0]?.total || 0;

    // ── Step 2: Total completed withdrawals ──────────────────────────────────
    const witResult = await Withdrawal.aggregate([
      { $match: { userId, status: 'Completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalWithdraw = witResult[0]?.total || 0;

    // ── Step 3: Remaining deposit ────────────────────────────────────────────
    //   remainingDeposit = totalDeposit − totalWithdraw
    const remainingDeposit = Math.max(0, totalDeposit - totalWithdraw);

    // ── Step 4: Max Withdrawal = Available Right Now ─────────────────────────
    //   BOTH are EQUAL: Remaining Deposit × 20%
    //   No reservation deduction — they are always identical
    const maxWithdrawal = remainingDeposit * 0.20;
    const availableNow  = maxWithdrawal;        // ← always equal to maxWithdrawal

    // ── Pending counts ───────────────────────────────────────────────────────
    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    // ── Recent 8 transactions ────────────────────────────────────────────────
    const recentDep = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWit = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);

    const recentTransactions = [
      ...recentDep.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWit.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    res.json({
      success: true,
      summary: {
        totalDeposit,       // SUM of Approved deposits (never decreases)
        totalWithdraw,      // SUM of Completed withdrawals only
        remainingDeposit,   // totalDeposit − totalWithdraw
        maxWithdrawal,      // remainingDeposit × 20%  ← MAX WITHDRAWAL
        availableNow,       // = maxWithdrawal (always equal) ← AVAILABLE RIGHT NOW
        pendingDeposits,
        pendingWithdrawals,
        // backward-compat keys
        totalApproved: totalDeposit,
        dailyLimit:    maxWithdrawal,
        remaining:     availableNow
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
      const f = { userId: req.user._id };
      if (status) f.status = status;
      deposits = await Deposit.find(f).sort({ createdAt: -1 });
    }

    if (!type || type === 'withdrawal') {
      const f = { userId: req.user._id };
      if (status) f.status = status;
      withdrawals = await Withdrawal.find(f).sort({ createdAt: -1 });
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
