const Deposit        = require('../models/Deposit');
const Withdrawal     = require('../models/Withdrawal');
const WithdrawalLock = require('../models/WithdrawalLock');

// ── Reuse same helpers as withdrawalController ────────────────────────────────
async function getLockStatus(userId) {
  const lock = await WithdrawalLock.findOne({ userId }).lean();
  const now  = new Date();
  if (!lock || !lock.lockUntil || new Date(lock.lockUntil) <= now) {
    return { canWithdraw: true, lockedAt: lock?.lockedAt||null,
      lockUntil: lock?.lockUntil||null, nextEligibleAt: null,
      hoursRemaining: 0, minutesRemaining: 0, secondsRemaining: 0 };
  }
  const msLeft = new Date(lock.lockUntil) - now;
  return {
    canWithdraw:      false,
    lockedAt:         lock.lockedAt,
    lockUntil:        lock.lockUntil,
    nextEligibleAt:   lock.lockUntil,
    hoursRemaining:   Math.floor(msLeft / (1000*60*60)),
    minutesRemaining: Math.floor((msLeft % (1000*60*60)) / (1000*60)),
    secondsRemaining: Math.floor((msLeft % (1000*60)) / 1000)
  };
}

async function getFinancials(userId) {
  const [depRow] = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApprovedDeposit = depRow?.total || 0;
  const [compRow] = await Withdrawal.aggregate([
    { $match: { userId, status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalCompletedWithdraw = compRow?.total || 0;
  const dailyWithdrawalLimit   = totalApprovedDeposit * 0.20;
  const availableNow           = Math.max(0, dailyWithdrawalLimit - totalCompletedWithdraw);
  return { totalApprovedDeposit, totalCompletedWithdraw, dailyWithdrawalLimit, availableNow };
}

// ─── GET /api/users/dashboard ─────────────────────────────────────────────────
const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;

    const [fin, lock] = await Promise.all([
      getFinancials(userId),
      getLockStatus(userId)
    ]);

    const pendingDeposits    = await Deposit.countDocuments({ userId, status: 'Pending' });
    const pendingWithdrawals = await Withdrawal.countDocuments({ userId, status: 'Pending' });

    // Recent transactions
    const recentDep = await Deposit.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentWit = await Withdrawal.find({ userId }).sort({ createdAt: -1 }).limit(4);
    const recentTransactions = [
      ...recentDep.map(d => ({ ...d.toObject(), txType: 'deposit' })),
      ...recentWit.map(w => ({ ...w.toObject(), txType: 'withdrawal' }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);

    // Last withdrawal request time
    const lastWit       = await Withdrawal.findOne({ userId }).sort({ createdAt: -1 }).lean();
    const lastRequestAt = lastWit?.createdAt || null;

    // Invitation code — auto-generate if missing
    const User   = require('../models/User');
    const crypto = require('crypto');
    let userDoc  = await User.findById(userId);
    if (!userDoc.invitationCode) {
      userDoc.invitationCode = crypto.randomUUID();
      await userDoc.save();
    }
    const frontendBase = process.env.FRONTEND_URL || 'https://dwms-money.vercel.app';
    const inviteLink   = `${frontendBase}/pages/register-customer.html?ref=${userDoc.invitationCode}`;

    res.json({
      success: true,
      summary: {
        // 4 financial cards
        totalApprovedDeposit:   fin.totalApprovedDeposit,
        totalCompletedWithdraw: fin.totalCompletedWithdraw,
        dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,
        availableNow:           fin.availableNow,
        reservedAmount:         0,
        // 24-hour lock (time-based, DB-stored)
        canWithdraw:       lock.canWithdraw,
        lockedAt:          lock.lockedAt,
        lockUntil:         lock.lockUntil,
        nextEligibleAt:    lock.nextEligibleAt,
        hoursRemaining:    lock.hoursRemaining,
        minutesRemaining:  lock.minutesRemaining,
        secondsRemaining:  lock.secondsRemaining,
        lastRequestAt,
        // pending counts
        pendingDeposits,
        pendingWithdrawals,
        // invitation
        invitationCode: userDoc.invitationCode,
        inviteLink,
        // backward compat aliases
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
    if (!user.invitationCode) {
      user.invitationCode = crypto.randomUUID();
      await user.save();
    }
    const frontendBase = process.env.FRONTEND_URL || 'https://dwms-money.vercel.app';
    const inviteLink   = `${frontendBase}/pages/register-customer.html?ref=${user.invitationCode}`;
    res.json({ success: true, invitationCode: user.invitationCode, inviteLink });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/users/allowances ────────────────────────────────────────────────
const getAllowances = async (req, res) => {
  try {
    // AllowanceLedger may not exist — return empty array gracefully
    let allowances = [];
    try {
      const AllowanceLedger = require('../models/AllowanceLedger');
      allowances = await AllowanceLedger.find({ customerId: req.user._id })
        .sort({ createdAt: -1 }).lean();
    } catch (e) { /* model not found — ignore */ }
    res.json({ success: true, allowances });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getTransactionHistory, getCustomerDashboard, getInvitationCode, getAllowances };
