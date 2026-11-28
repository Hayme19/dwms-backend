const Deposit = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');

// @GET /api/users/transactions — customer full transaction history
const getTransactionHistory = async (req, res) => {
  try {
    const { type, status } = req.query;

    let deposits = [];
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

    // Merge and sort
    const all = [
      ...deposits.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...withdrawals.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ success: true, transactions: all });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/users/dashboard — customer dashboard summary
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    // Total approved deposits
    const depositResult = await Deposit.aggregate([
      { $match: { userId, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalApproved = depositResult[0]?.total || 0;
    const dailyLimit = totalApproved * 0.20;

    // Withdrawn today
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const withdrawnResult = await Withdrawal.aggregate([
      {
        $match: {
          userId,
          status: { $in: ['Approved', 'Completed'] },
          createdAt: { $gte: startOfDay, $lte: endOfDay }
        }
      },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const withdrawnToday = withdrawnResult[0]?.total || 0;
    const remaining = Math.max(0, dailyLimit - withdrawnToday);

    // Pending counts
    const pendingDeposits = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    // Recent transactions (last 8)
    const recentDeposits = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWithdrawals = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);

    const recentTransactions = [
      ...recentDeposits.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWithdrawals.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    res.json({
      success: true,
      summary: {
        totalApproved,
        dailyLimit,
        withdrawnToday,
        remaining,
        pendingDeposits,
        pendingWithdrawals
      },
      recentTransactions
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getTransactionHistory, getCustomerDashboard };
