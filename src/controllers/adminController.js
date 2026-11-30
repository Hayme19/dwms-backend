const User       = require('../models/User');
const Deposit    = require('../models/Deposit');
const Withdrawal = require('../models/Withdrawal');
const AuditLog   = require('../models/AuditLog');
const { getSystemFinancials, getCustomerFinancials } = require('../helpers/financials');

// ─── GET /api/admin/dashboard ─────────────────────────────────────────────────
const getDashboard = async (req, res) => {
  try {
    const totalCustomers = await User.countDocuments({ role: 'customer' });
    const fin = await getSystemFinancials();

    const pendingDeposits  = await Deposit.countDocuments({ status: 'Pending' });
    const approvedDeposits = await Deposit.countDocuments({ status: 'Approved' });
    const rejectedDeposits = await Deposit.countDocuments({ status: 'Rejected' });
    const completedWithdrawals = await Withdrawal.countDocuments({ status: 'Completed' });
    const pendingWithdrawals   = fin.pendingWithdrawalsCount;
    const approvedNotCompleted = fin.approvedNotCompletedCount;

    const recentDeposits = await Deposit.find()
      .populate('userId', 'fullName').sort({ createdAt: -1 }).limit(5);
    const recentWithdrawals = await Withdrawal.find()
      .populate('userId', 'fullName').sort({ createdAt: -1 }).limit(5);
    const auditLogs = await AuditLog.find()
      .populate('adminId', 'fullName').sort({ createdAt: -1 }).limit(10);

    res.json({
      success: true,
      stats: {
        totalCustomers,
        // ── 4 dashboard cards (system-wide) ────────────────────────────────
        totalApprovedDeposit:   fin.totalApprovedDeposit,
        totalCompletedWithdraw: fin.totalCompletedWithdraw,
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,   // system-wide 20% of total approved
        reservedAmount:         fin.reservedAmount,
        // ── counts ──────────────────────────────────────────────────────────
        pendingDeposits,
        approvedDeposits,
        rejectedDeposits,
        pendingWithdrawals,
        approvedNotCompleted,
        completedWithdrawals,
        // ── New allowance metrics ────────────────────────────────────────────
        totalDirectAllowanceGenerated:   fin.totalDirectAllowanceGenerated,
        totalInvitationAllowanceGenerated: fin.totalInvitationAllowanceGenerated,
        totalAllowanceGenerated:         fin.totalAllowanceGenerated,
        approvedNotCompletedAmount:      fin.approvedNotCompletedAmount,
        // ── backward compat ──────────────────────────────────────────────────
        totalApprovedDeposits:     fin.totalApprovedDeposit,
        totalWithdraw:             fin.totalCompletedWithdraw,
        adminTotalDeposit:         fin.totalApprovedDeposit,
        adminTotalWithdraw:        fin.totalCompletedWithdraw,
        sumApprovedDeposits:       fin.totalApprovedDeposit,
        sumCompletedWithdrawals:   fin.totalCompletedWithdraw,
        // keep old "availableWithdrawal" key pointing to system-wide limit
        availableWithdrawal:       fin.dailyWithdrawalLimit,
        remainingDeposit:          fin.totalApprovedDeposit - fin.totalCompletedWithdraw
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

    const customersWithStats = await Promise.all(customers.map(async (c) => {
      const fin = await getCustomerFinancials(c._id);
      const pendingDeposits    = await Deposit.countDocuments({ userId: c._id, status: 'Pending' });
      const pendingWithdrawals = await Withdrawal.countDocuments({ userId: c._id, status: 'Pending' });
      return {
        ...c.toObject(),
        totalApprovedDeposits:  fin.totalApprovedDeposit,
        totalWithdrawals:       fin.totalCompletedWithdraw,
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,
        availableNow:           fin.availableNow,
        pendingDeposits,
        pendingWithdrawals
      };
    }));

    res.json({ success: true, customers: customersWithStats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/customers/:id/transactions ───────────────────────────────
const getCustomerTransactions = async (req, res) => {
  try {
    const customer = await User.findById(req.params.id);
    if (!customer || customer.role !== 'customer')
      return res.status(404).json({ success: false, message: 'Customer not found.' });
    const deposits    = await Deposit.find({ userId: req.params.id }).sort({ createdAt: -1 });
    const withdrawals = await Withdrawal.find({ userId: req.params.id }).sort({ createdAt: -1 });
    const fin = await getCustomerFinancials(req.params.id);
    res.json({ success: true, customer, deposits, withdrawals, financials: fin });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/admin/audit-logs ───────────────────────────────────────────────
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

// ─── GET /api/admin/allowances ───────────────────────────────────────────────
const getAllowancesAdmin = async (req, res) => {
  try {
    const AllowanceLedger = require('../models/AllowanceLedger');
    const allowances = await AllowanceLedger.find({})
      .populate('customerId', 'fullName phoneNumber')
      .populate('sourceDepositOwnerId', 'fullName phoneNumber')
      .sort({ createdAt: -1 }).lean();
    res.json({ success: true, allowances });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDashboard, getCustomers, getCustomerTransactions, getAuditLogs, getAllowancesAdmin };
