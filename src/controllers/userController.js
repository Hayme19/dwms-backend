const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const { getCustomerFinancials, getWithdrawalCooldown } = require('../helpers/financials');

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    const fin      = await getCustomerFinancials(userId);
    const cooldown = await getWithdrawalCooldown(userId);

    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    const recentDep = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWit = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentTransactions = [
      ...recentDep.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWit.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    res.json({
      success: true,
      summary: {
        // ── 4 dashboard cards ───────────────────────────────────────────────
        totalApprovedDeposit:   fin.totalApprovedDeposit,   // SUM(Approved deposits)
        totalCompletedWithdraw: fin.totalCompletedWithdraw, // SUM(Completed withdrawals)
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,   // Total Approved × 20%
        availableNow:           fin.availableNow,           // limit − reserved
        reservedAmount:         fin.reservedAmount,
        // ── 24-hour cooldown ────────────────────────────────────────────────
        canWithdraw:       cooldown.canWithdraw,
        lastCompletedAt:   cooldown.lastCompletedAt,
        nextEligibleAt:    cooldown.nextEligibleAt,
        hoursRemaining:    cooldown.hoursRemaining,
        minutesRemaining:  cooldown.minutesRemaining,
        secondsRemaining:  cooldown.secondsRemaining,
        // ── pending counts ──────────────────────────────────────────────────
        pendingDeposits,
        pendingWithdrawals,
        // ── backward-compat aliases ─────────────────────────────────────────
        totalDeposit:   fin.totalApprovedDeposit,
        totalWithdraw:  fin.totalCompletedWithdraw,
        totalApproved:  fin.totalApprovedDeposit,
        maxWithdrawal:  fin.dailyWithdrawalLimit,
        remaining:      fin.availableNow,
        dailyLimit:     fin.dailyWithdrawalLimit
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
    let deposits = [], withdrawals = [];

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
