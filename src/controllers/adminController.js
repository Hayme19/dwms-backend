const User       = require('../models/User');
const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const AuditLog   = require('../models/AuditLog');
const { getSystemFinancials } = require('../helpers/financials');

// ─── GET /api/admin/dashboard ─────────────────────────────────────────────────
const getDashboard = async (req, res) => {
  try {
    const totalCustomers = await User.countDocuments({ role: 'customer' });

    // All 4 cards — system-wide totals (all customers)
    const fin = await getSystemFinancials();

    // Pending counts
    const pendingDeposits    = await Deposit.countDocuments({ status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ status: 'Pending' });

    // Extra counts for secondary row
    const approvedDeposits     = await Deposit.countDocuments({ status: 'Approved' });
    const rejectedDeposits     = await Deposit.countDocuments({ status: 'Rejected' });
    const completedWithdrawals = await Withdrawal.countDocuments({ status: 'Completed' });

    // Recent activity
    const recentDeposits = await Deposit.find()
      .populate('userId', 'fullName').sort({ createdAt: -1 }).limit(5);
    const recentWithdrawals = await Withdrawal.find()
      .populate('userId', 'fullName').sort({ createdAt: -1 }).limit(5);

    // Recent audit logs
    const auditLogs = await AuditLog.find()
      .populate('adminId', 'fullName').sort({ createdAt: -1 }).limit(10);

    res.json({
      success: true,
      stats: {
        totalCustomers,
        // ── 4 required financial cards (system-wide) ────────────────────────
        totalApprovedDeposit:  fin.totalApprovedDeposit,  // Card 1
        totalWithdraw:         fin.totalWithdraw,          // Card 2
        remainingDeposit:      fin.remainingDeposit,       // Card 3
        availableWithdrawal:   fin.availableWithdrawal,    // Card 4
        // ── counts ──────────────────────────────────────────────────────────
        pendingDeposits,
        pendingWithdrawals,
        approvedDeposits,
        rejectedDeposits,
        completedWithdrawals,
        // ── backward-compat aliases ──────────────────────────────────────────
        adminTotalDeposit:          fin.remainingDeposit,
        adminTotalWithdraw:         fin.totalWithdraw,
        sumApprovedDeposits:        fin.totalApprovedDeposit,
        sumCompletedWithdrawals:    fin.totalWithdraw,
        totalApprovedDeposits:      fin.totalApprovedDeposit,
        totalProcessedWithdrawals:  fin.totalWithdraw
      },
      recentDeposits,
      recentWithdrawals,
      auditLogs
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/customers ─────────────────────────────────────────────────
const getCustomers = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = { role: 'customer' };
    if (search) {
      filter.$or = [
        { fullName:    { $regex: search, $options: 'i' } },
        { phoneNumber: { $regex: search, $options: 'i' } }
      ];
    }

    const customers = await User.find(filter).sort({ createdAt: -1 });
    const { getCustomerFinancials } = require('../helpers/financials');

    const customersWithStats = await Promise.all(customers.map(async (c) => {
      const fin = await getCustomerFinancials(c._id);
      const pendingDeposits    = await Deposit.countDocuments({ userId: c._id, status: 'Pending' });
      const pendingWithdrawals = await Withdrawal.countDocuments({ userId: c._id, status: 'Pending' });
      return {
        ...c.toObject(),
        totalApprovedDeposits:  fin.totalApprovedDeposit,   // SUM(Approved deposits)
        totalWithdrawals:       fin.totalWithdraw,           // SUM(Approved+Completed withdrawals)
        remainingDeposit:       fin.remainingDeposit,        // netBase ÷ 1.20
        availableWithdrawal:    fin.availableWithdrawal,     // netBase − Remaining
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
      .sort({ createdAt: -1 }).limit(100);
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDashboard, getCustomers, getCustomerTransactions, getAuditLogs };
