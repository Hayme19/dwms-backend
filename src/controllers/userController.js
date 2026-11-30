const Deposit         = require('../models/Deposit');
const Withdrawal      = require('../models/Withdrawal');
const AllowanceLedger = require('../models/AllowanceLedger');
const { getCustomerFinancials, getWithdrawalCooldown, getWithdrawalLockStatus } = require('../helpers/financials');

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    const fin      = await getCustomerFinancials(userId);
    const cooldown = await getWithdrawalLockStatus(userId);

    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    const recentDep = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWit = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentTransactions = [
      ...recentDep.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWit.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    // Most recent withdrawal for lastRequestAt
    const lastWithdrawal = await Withdrawal.findOne({ userId })
      .sort({ createdAt: -1 }).limit(1).lean();
    const lastRequestAt = lastWithdrawal ? lastWithdrawal.createdAt : null;

    // Fetch invitation code — auto-generate for existing users who don't have one
    const User   = require('../models/User');
    const crypto = require('crypto');
    let userDoc  = await User.findById(userId);
    if (!userDoc.invitationCode) {
      userDoc.invitationCode = crypto.randomUUID();
      await userDoc.save();
    }
    const frontendBase = process.env.FRONTEND_URL || 'https://dwms-money.netlify.app';
    const inviteLink   = `${frontendBase}/pages/register-customer.html?ref=${userDoc.invitationCode}`;

    res.json({
      success: true,
      summary: {
        // ── 4 original dashboard cards ──────────────────────────────────────
        totalApprovedDeposit:   fin.totalApprovedDeposit,
        totalCompletedWithdraw: fin.totalCompletedWithdraw,
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,
        availableNow:           fin.availableNow,
        reservedAmount:         fin.reservedAmount,
        // ── New allowance breakdown ──────────────────────────────────────────
        directAllowance:        fin.directAllowance,
        invitationAllowance:    fin.invitationAllowance,
        totalAllowance:         fin.totalAllowance,
        // ── Withdrawal lock ──────────────────────────────────────────────────
        canWithdraw:       cooldown.canWithdraw,
        lockedAt:          cooldown.lockedAt,
        lockUntil:         cooldown.lockUntil,
        lastCompletedAt:   cooldown.lockedAt,  // backward compat
        nextEligibleAt:    cooldown.nextEligibleAt,
        hoursRemaining:    cooldown.hoursRemaining,
        minutesRemaining:  cooldown.minutesRemaining,
        secondsRemaining:  cooldown.secondsRemaining,
        lastRequestAt,
        // ── Pending counts ───────────────────────────────────────────────────
        pendingDeposits,
        pendingWithdrawals,
        // ── Invitation ───────────────────────────────────────────────────────
        invitationCode: userDoc?.invitationCode || null,
        inviteLink,
        // ── Backward-compat aliases ──────────────────────────────────────────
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

// ─── GET /api/users/invitation-code ───────────────────────────────────────────
const getInvitationCode = async (req, res) => {
  try {
    const User   = require('../models/User');
    const crypto = require('crypto');
    let user = await User.findById(req.user._id);

    // Auto-generate invitationCode for existing users who don't have one
    if (!user.invitationCode) {
      user.invitationCode = crypto.randomUUID();
      await user.save();
    }

    const frontendBase = process.env.FRONTEND_URL || 'https://dwms-money.netlify.app';
    const inviteLink   = `${frontendBase}/pages/register-customer.html?ref=${user.invitationCode}`;

    res.json({ success: true, invitationCode: user.invitationCode, inviteLink });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/users/allowances ────────────────────────────────────────────────
const getAllowances = async (req, res) => {
  try {
    const entries = await AllowanceLedger.find({ customerId: req.user._id })
      .sort({ createdAt: -1 }).lean();
    res.json({ success: true, allowances: entries });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getTransactionHistory, getCustomerDashboard, getInvitationCode, getAllowances };
