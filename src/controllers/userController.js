const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const { getCustomerFinancials } = require('../helpers/financials');

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    // All 4 cards + validation helpers — single source of truth
    const fin = await getCustomerFinancials(userId);

    // Pending counts
    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    // Recent 8 transactions
    const recentDep = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWit = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentTransactions = [
      ...recentDep.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWit.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    res.json({
      success: true,
      summary: {
        // ── 4 required financial cards ──────────────────────────────────────
        totalApprovedDeposit:  fin.totalApprovedDeposit,  // Card 1
        totalWithdraw:         fin.totalWithdraw,          // Card 2
        remainingDeposit:      fin.remainingDeposit,       // Card 3
        availableWithdrawal:   fin.availableWithdrawal,    // Card 4
        // ── withdrawal page helpers ──────────────────────────────────────────
        reservedAmount:        fin.reservedAmount,
        allowedNow:            fin.allowedNow,
        // ── pending counts ───────────────────────────────────────────────────
        pendingDeposits,
        pendingWithdrawals,
        // ── backward-compat aliases (old frontend keys) ──────────────────────
        totalDeposit:   fin.totalApprovedDeposit,
        totalApproved:  fin.totalApprovedDeposit,
        maxWithdrawal:  fin.availableWithdrawal,
        availableNow:   fin.availableWithdrawal,
        dailyLimit:     fin.availableWithdrawal,
        remaining:      fin.availableWithdrawal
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
