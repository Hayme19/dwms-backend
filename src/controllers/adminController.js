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

      // Referral info
      let referredByName = null;
      if (c.referredBy) {
        const referrer = await User.findById(c.referredBy).select('fullName phoneNumber').lean();
        referredByName = referrer ? `${referrer.fullName} (${referrer.phoneNumber})` : null;
      }

      // Count how many customers this customer has invited
      const invitedCount = await User.countDocuments({ referredBy: c._id });

      return {
        ...c.toObject(),
        totalApprovedDeposits:  fin.totalApprovedDeposit,
        totalWithdrawals:       fin.totalCompletedWithdraw,
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,
        remainingDeposit:       fin.totalApprovedDeposit - fin.totalCompletedWithdraw,
        availableWithdrawal:    fin.availableNow,
        availableNow:           fin.availableNow,
        pendingDeposits,
        pendingWithdrawals,
        referredByName,
        invitedCount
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

// ─── POST /api/admin/migrate-allowances ──────────────────────────────────────
const migrateAllowances = async (req, res) => {
  try {
    const AllowanceLedger = require('../models/AllowanceLedger');
    const User = require('../models/User');

    const approvedDeposits = await Deposit.find({ status: 'Approved' }).lean();

    let created = 0;
    let skipped = 0;
    const errors = [];

    for (const deposit of approvedDeposits) {
      const approvalTimestamp = deposit.reviewedAt || deposit.createdAt;
      const windowStart = approvalTimestamp;
      const windowEnd   = new Date(approvalTimestamp.getTime() + 24 * 60 * 60 * 1000);

      // A) DIRECT_DEPOSIT entry (20%) for the deposit owner
      try {
        const existingDirect = await AllowanceLedger.findOne({
          sourceDepositId: deposit._id,
          type: 'DIRECT_DEPOSIT',
          customerId: deposit.userId
        });

        if (existingDirect) {
          skipped++;
        } else {
          await AllowanceLedger.findOneAndUpdate(
            { sourceDepositId: deposit._id, type: 'DIRECT_DEPOSIT', customerId: deposit.userId },
            {
              $setOnInsert: {
                customerId:              deposit.userId,
                sourceDepositId:         deposit._id,
                sourceDepositOwnerId:    deposit.userId,
                referrerId:              null,
                type:                    'DIRECT_DEPOSIT',
                percentage:              20,
                sourceDepositAmount:     deposit.amount,
                allowanceAmount:         deposit.amount * 0.20,
                approvalTimestamp,
                windowStart,
                windowEnd,
                status:                  'ACTIVE',
                consumedByWithdrawalId:  null
              }
            },
            { upsert: true, new: true }
          );
          created++;
        }
      } catch (err) {
        errors.push(`DIRECT_DEPOSIT for deposit ${deposit._id}: ${err.message}`);
      }

      // B) INVITATION entry (10%) for referrer, if deposit owner was referred
      try {
        const depositOwner = await User.findById(deposit.userId).lean();
        if (depositOwner && depositOwner.referredBy) {
          const existingInvite = await AllowanceLedger.findOne({
            sourceDepositId: deposit._id,
            type: 'INVITATION',
            customerId: depositOwner.referredBy
          });

          if (existingInvite) {
            skipped++;
          } else {
            await AllowanceLedger.findOneAndUpdate(
              { sourceDepositId: deposit._id, type: 'INVITATION', customerId: depositOwner.referredBy },
              {
                $setOnInsert: {
                  customerId:              depositOwner.referredBy,
                  sourceDepositId:         deposit._id,
                  sourceDepositOwnerId:    deposit.userId,
                  referrerId:              depositOwner.referredBy,
                  type:                    'INVITATION',
                  percentage:              10,
                  sourceDepositAmount:     deposit.amount,
                  allowanceAmount:         deposit.amount * 0.10,
                  approvalTimestamp,
                  windowStart,
                  windowEnd,
                  status:                  'ACTIVE',
                  consumedByWithdrawalId:  null
                }
              },
              { upsert: true, new: true }
            );
            created++;
          }
        }
      } catch (err) {
        errors.push(`INVITATION for deposit ${deposit._id}: ${err.message}`);
      }
    }

    res.json({ success: true, summary: { created, skipped, errors } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDashboard, getCustomers, getCustomerTransactions, getAuditLogs, getAllowancesAdmin, migrateAllowances };
