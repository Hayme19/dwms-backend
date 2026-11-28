const User = require('../models/User');
const Deposit = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const AuditLog = require('../models/AuditLog');

// @GET /api/admin/dashboard
const getDashboard = async (req, res) => {
  try {
    const totalCustomers = await User.countDocuments({ role: 'customer' });

    const depositStats = await Deposit.aggregate([
      { $match: { status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalApprovedDeposits = depositStats[0]?.total || 0;

    const withdrawalStats = await Withdrawal.aggregate([
      { $match: { status: { $in: ['Approved', 'Completed'] } } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalProcessedWithdrawals = withdrawalStats[0]?.total || 0;

    const pendingDeposits = await Deposit.countDocuments({ status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ status: 'Pending' });

    // Recent activity (last 10)
    const recentDeposits = await Deposit.find()
      .populate('userId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(5);

    const recentWithdrawals = await Withdrawal.find()
      .populate('userId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(5);

    // Recent audit logs
    const auditLogs = await AuditLog.find()
      .populate('adminId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(10);

    res.json({
      success: true,
      stats: {
        totalCustomers,
        totalApprovedDeposits,
        totalProcessedWithdrawals,
        pendingDeposits,
        pendingWithdrawals
      },
      recentDeposits,
      recentWithdrawals,
      auditLogs
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/admin/customers
const getCustomers = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = { role: 'customer' };

    if (search) {
      filter.$or = [
        { fullName: { $regex: search, $options: 'i' } },
        { phoneNumber: { $regex: search, $options: 'i' } }
      ];
    }

    const customers = await User.find(filter).sort({ createdAt: -1 });

    // Get stats for each customer
    const customersWithStats = await Promise.all(customers.map(async (c) => {
      const depositResult = await Deposit.aggregate([
        { $match: { userId: c._id, status: 'Approved' } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]);

      const withdrawalResult = await Withdrawal.aggregate([
        { $match: { userId: c._id, status: { $in: ['Approved', 'Completed'] } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]);

      const pendingDeposits = await Deposit.countDocuments({ userId: c._id, status: 'Pending' });
      const pendingWithdrawals = await Withdrawal.countDocuments({ userId: c._id, status: 'Pending' });

      return {
        ...c.toObject(),
        totalApprovedDeposits: depositResult[0]?.total || 0,
        totalWithdrawals: withdrawalResult[0]?.total || 0,
        pendingDeposits,
        pendingWithdrawals
      };
    }));

    res.json({ success: true, customers: customersWithStats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/admin/customers/:id/transactions
const getCustomerTransactions = async (req, res) => {
  try {
    const customer = await User.findById(req.params.id);
    if (!customer || customer.role !== 'customer') {
      return res.status(404).json({ success: false, message: 'Customer not found.' });
    }

    const deposits = await Deposit.find({ userId: req.params.id }).sort({ createdAt: -1 });
    const withdrawals = await Withdrawal.find({ userId: req.params.id }).sort({ createdAt: -1 });

    res.json({ success: true, customer, deposits, withdrawals });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/admin/audit-logs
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
