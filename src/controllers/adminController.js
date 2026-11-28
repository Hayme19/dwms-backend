const User       = require('../models/User');
const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const AuditLog   = require('../models/AuditLog');

// ─── GET /api/admin/dashboard ─────────────────────────────────────────────────
const getDashboard = async (req, res) => {
  try {
    const totalCustomers = await User.countDocuments({ role: 'customer' });

    // ── Sum of ALL approved deposits (across all customers) ─────────────────
    const depositStats = await Deposit.aggregate([
      { $match: { status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const sumApprovedDeposits = depositStats[0]?.total || 0;

    // ── Sum of COMPLETED withdrawals only ───────────────────────────────────
    const completedWithdrawalStats = await Withdrawal.aggregate([
      { $match: { status: 'Completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const sumCompletedWithdrawals = completedWithdrawalStats[0]?.total || 0;

    // ── Admin Total Deposit = Approved deposits − Completed withdrawals ──────
    // This shows the current net balance held in the system
    const adminTotalDeposit  = Math.max(0, sumApprovedDeposits - sumCompletedWithdrawals);
    // ── Admin Total Withdraw = only completed withdrawals ───────────────────
    const adminTotalWithdraw = sumCompletedWithdrawals;

    // ── Pending counts ───────────────────────────────────────────────────────
    const pendingDeposits    = await Deposit.countDocuments({ status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ status: 'Pending' });

    // ── Extra stats for dashboard cards ────────────────────────────────────
    const approvedDeposits   = await Deposit.countDocuments({ status: 'Approved' });
    const rejectedDeposits   = await Deposit.countDocuments({ status: 'Rejected' });
    const completedWithdrawals = await Withdrawal.countDocuments({ status: 'Completed' });

    // ── Recent activity ──────────────────────────────────────────────────────
    const recentDeposits = await Deposit.find()
      .populate('userId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(5);

    const recentWithdrawals = await Withdrawal.find()
      .populate('userId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(5);

    // ── Recent audit logs ────────────────────────────────────────────────────
    const auditLogs = await AuditLog.find()
      .populate('adminId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(10);

    res.json({
      success: true,
      stats: {
        totalCustomers,
        // Admin dashboard deposit = net balance (approved − completed withdrawals)
        adminTotalDeposit,
        // Admin dashboard withdraw = sum of completed withdrawals
        adminTotalWithdraw,
        // Raw sums (for reference)
        sumApprovedDeposits,
        sumCompletedWithdrawals,
        // Pending
        pendingDeposits,
        pendingWithdrawals,
        // Counts
        approvedDeposits,
        rejectedDeposits,
        completedWithdrawals,
        // Backward compat
        totalApprovedDeposits:    sumApprovedDeposits,
        totalProcessedWithdrawals: sumCompletedWithdrawals
      },
      recentDeposits,
      recentWithdrawals,
      auditLogs
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/customers ────────────────────────────────────────────────
const getCustomers = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = { role: 'customer' };

    if (search) {
      filter.$or = [
        { fullName:     { $regex: search, $options: 'i' } },
        { phoneNumber:  { $regex: search, $options: 'i' } }
      ];
    }

    const customers = await User.find(filter).sort({ createdAt: -1 });

    const customersWithStats = await Promise.all(customers.map(async (c) => {
      // Total approved deposits (historical)
      const depositResult = await Deposit.aggregate([
        { $match: { userId: c._id, status: 'Approved' } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]);
      const totalApprovedDeposits = depositResult[0]?.total || 0;

      // Total COMPLETED withdrawals only
      const withdrawalResult = await Withdrawal.aggregate([
        { $match: { userId: c._id, status: { $in: ['Approved', 'Completed'] } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]);
      const totalCompletedWithdrawals = withdrawalResult[0]?.total || 0;

      const pendingDeposits    = await Deposit.countDocuments({ userId: c._id, status: 'Pending' });
      const pendingWithdrawals = await Withdrawal.countDocuments({ userId: c._id, status: 'Pending' });

      return {
        ...c.toObject(),
        totalApprovedDeposits,
        totalWithdrawals: totalCompletedWithdrawals,
        pendingDeposits,
        pendingWithdrawals
      };
    }));

    res.json({ success: true, customers: customersWithStats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/customers/:id/transactions ────────────────────────────────
const getCustomerTransactions = async (req, res) => {
  try {
    const customer = await User.findById(req.params.id);
    if (!customer || customer.role !== 'customer') {
      return res.status(404).json({ success: false, message: 'Customer not found.' });
    }

    const deposits    = await Deposit.find({ userId: req.params.id }).sort({ createdAt: -1 });
    const withdrawals = await Withdrawal.find({ userId: req.params.id }).sort({ createdAt: -1 });

    res.json({ success: true, customer, deposits, withdrawals });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/audit-logs ────────────────────────────────────────────────
const getAuditLogs = async (req, res) => {
  try {
    const logs = await AuditLog.find()
      .populate('adminId', 'fullName phoneNumber')
      .sort({ createdAt: -1 })
      .limit(100);

    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDashboard, getCustomers, getCustomerTransactions, getAuditLogs };
