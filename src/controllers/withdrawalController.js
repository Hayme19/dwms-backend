/**
 * withdrawalController.js
 *
 * BUSINESS RULES:
 *  1. Customer submits withdrawal → 24-hour lock starts IMMEDIATELY in DB
 *  2. Lock runs in DB — survives logout / login / browser close / device change
 *  3. After exactly 24 hours → lock expires → customer can withdraw again
 *  4. Repeats every withdrawal (every 24h)
 *  5. Lock is TIME-BASED ONLY — does NOT depend on admin approve/reject/complete
 *  6. Admin still approves/rejects/completes for record keeping
 *  7. Daily limit = Total Approved Deposits × 20%
 */

const Withdrawal     = require('../models/Withdrawal');
const Deposit        = require('../models/Deposit');
const AuditLog       = require('../models/AuditLog');
const WithdrawalLock = require('../models/WithdrawalLock');

// ── Helper: get lock status from DB ──────────────────────────────────────────
async function getLockStatus(userId) {
  const lock = await WithdrawalLock.findOne({ userId }).lean();
  const now  = new Date();

  if (!lock || !lock.lockUntil || new Date(lock.lockUntil) <= now) {
    return {
      canWithdraw:      true,
      lockedAt:         lock?.lockedAt   || null,
      lockUntil:        lock?.lockUntil  || null,
      nextEligibleAt:   null,
      hoursRemaining:   0,
      minutesRemaining: 0,
      secondsRemaining: 0
    };
  }

  const msLeft           = new Date(lock.lockUntil) - now;
  const hoursRemaining   = Math.floor(msLeft / (1000 * 60 * 60));
  const minutesRemaining = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  const secondsRemaining = Math.floor((msLeft % (1000 * 60)) / 1000);

  return {
    canWithdraw:      false,
    lockedAt:         lock.lockedAt,
    lockUntil:        lock.lockUntil,
    nextEligibleAt:   lock.lockUntil,
    hoursRemaining,
    minutesRemaining,
    secondsRemaining
  };
}

// ── Helper: get customer's deposit-based financial info ──────────────────────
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

  const dailyWithdrawalLimit = totalApprovedDeposit * 0.20;
  const availableNow         = Math.max(0, dailyWithdrawalLimit - totalCompletedWithdraw);

  return { totalApprovedDeposit, totalCompletedWithdraw, dailyWithdrawalLimit, availableNow };
}

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const [fin, lock] = await Promise.all([
      getFinancials(req.user._id),
      getLockStatus(req.user._id)
    ]);

    res.json({
      success: true,
      // Financial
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
      // backward compat
      maxWithdrawal: fin.dailyWithdrawalLimit,
      remaining:     fin.availableNow,
      dailyLimit:    fin.dailyWithdrawalLimit
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── POST /api/withdrawals ────────────────────────────────────────────────────
const createWithdrawal = async (req, res) => {
  try {
    const { amount, cbeAccountNumber, cbeAccountHolder } = req.body;

    // Validate inputs
    if (!amount)
      return res.status(400).json({ success: false, message: 'Withdrawal amount is required.' });
    if (!cbeAccountNumber?.trim())
      return res.status(400).json({ success: false, message: 'CBE account number is required.' });
    if (!cbeAccountHolder?.trim())
      return res.status(400).json({ success: false, message: 'CBE account holder name is required.' });

    const requestedAmount = parseFloat(amount);
    if (isNaN(requestedAmount) || requestedAmount <= 0)
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });

    // ── CHECK 1: 24-hour time lock (DB-based, survives logout) ───────────────
    const lock = await getLockStatus(req.user._id);
    if (!lock.canWithdraw) {
      return res.status(429).json({
        success:         false,
        message:         `Withdrawal is locked. ${lock.hoursRemaining}h ${lock.minutesRemaining}m ${lock.secondsRemaining}s remaining until next withdrawal.`,
        canWithdraw:     false,
        lockUntil:       lock.lockUntil,
        nextEligibleAt:  lock.nextEligibleAt,
        hoursRemaining:  lock.hoursRemaining,
        minutesRemaining: lock.minutesRemaining,
        secondsRemaining: lock.secondsRemaining
      });
    }

    // ── CHECK 2: Must have approved deposits ─────────────────────────────────
    const fin = await getFinancials(req.user._id);
    if (fin.totalApprovedDeposit === 0)
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first.'
      });

    // ── CHECK 3: Amount within daily limit ───────────────────────────────────
    if (requestedAmount > fin.availableNow)
      return res.status(400).json({
        success: false,
        message: `Amount exceeds your available withdrawal limit of ETB ${fin.availableNow.toFixed(2)}.`
      });

    // ── CREATE withdrawal record ──────────────────────────────────────────────
    const userId = req.user._id;  // define userId here

    const withdrawal = await Withdrawal.create({
      userId:           userId,
      amount:           requestedAmount,
      paymentMethod:    'CBE',
      bankName:         'Commercial Bank of Ethiopia (CBE)',
      cbeAccountNumber: cbeAccountNumber.trim(),
      cbeAccountHolder: cbeAccountHolder.trim(),
      accountDetails:   `CBE | ${cbeAccountNumber.trim()} | ${cbeAccountHolder.trim()}`,
      status:           'Pending'
    });

    // ── START 24-HOUR LOCK IN DB (time-based, not admin-based) ───────────────
    const lockNow   = new Date();
    const lockUntil = new Date(lockNow.getTime() + 24 * 60 * 60 * 1000); // +24h

    await WithdrawalLock.findOneAndUpdate(
      { userId: req.user._id },
      {
        userId,
        lockedAt:                lockNow,
        lockUntil:               lockUntil,
        lastWithdrawalRequestId: withdrawal._id
      },
      { upsert: true, new: true }
    );

    await withdrawal.populate('userId', 'fullName phoneNumber');

    res.status(201).json({
      success:  true,
      message:  'Withdrawal submitted. The 24-hour timer has started. You can withdraw again after 24 hours.',
      withdrawal,
      lockUntil
    });
  } catch (err) {
    console.error('createWithdrawal error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/withdrawals/my ──────────────────────────────────────────────────
const getMyWithdrawals = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = { userId: req.user._id };
    if (status) filter.status = status;
    const withdrawals = await Withdrawal.find(filter).sort({ createdAt: -1 });
    res.json({ success: true, withdrawals });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /api/withdrawals (admin) ─────────────────────────────────────────────
const getAllWithdrawals = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;

    const withdrawals = await Withdrawal.find(filter)
      .populate('userId', 'fullName phoneNumber')
      .populate('reviewedBy', 'fullName')
      .sort({ createdAt: -1 })
      .lean();

    // Ensure CBE fields always present
    const enriched = withdrawals.map(w => {
      let num = w.cbeAccountNumber || '';
      let hld = w.cbeAccountHolder || '';
      if ((!num || !hld) && w.accountDetails) {
        try {
          const p = JSON.parse(w.accountDetails);
          num = num || p.accountNumber || '';
          hld = hld || p.accountHolder || '';
        } catch {
          const parts = (w.accountDetails || '').split('|').map(s => s.trim());
          num = num || parts[1] || '';
          hld = hld || parts[2] || '';
        }
      }
      return { ...w, cbeAccountNumber: num, cbeAccountHolder: hld,
        bankName: w.bankName || 'Commercial Bank of Ethiopia (CBE)' };
    });

    res.json({ success: true, withdrawals: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/review (admin approve/reject) ────────────────
const reviewWithdrawal = async (req, res) => {
  try {
    const { action, adminNotes, rejectionReason } = req.body;
    if (!['approve', 'reject'].includes(action))
      return res.status(400).json({ success: false, message: 'Invalid action.' });

    const withdrawal = await Withdrawal.findById(req.params.id)
      .populate('userId', 'fullName phoneNumber');
    if (!withdrawal)
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    if (withdrawal.status !== 'Pending')
      return res.status(400).json({ success: false, message: 'Already processed.' });

    withdrawal.status       = action === 'approve' ? 'Approved' : 'Rejected';
    withdrawal.adminNotes   = adminNotes || '';
    withdrawal.reviewedBy   = req.user._id;
    withdrawal.reviewedAt   = new Date();
    if (action === 'approve') withdrawal.approvedAt      = new Date();
    if (action === 'reject')  withdrawal.rejectionReason = rejectionReason || adminNotes || '';
    await withdrawal.save();

    await AuditLog.create({
      adminId:    req.user._id,
      action:     `${action}_withdrawal`,
      targetType: 'withdrawal',
      targetId:   withdrawal._id,
      details:    `Withdrawal #${withdrawal._id} ${withdrawal.status} by ${req.user.fullName}`
    });

    res.json({ success: true, message: `Withdrawal ${withdrawal.status}.`, withdrawal });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/complete (admin) ─────────────────────────────
const completeWithdrawal = async (req, res) => {
  try {
    const { transactionReference, adminNotes } = req.body;
    const withdrawal = await Withdrawal.findById(req.params.id);
    if (!withdrawal)
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    if (withdrawal.status !== 'Approved')
      return res.status(400).json({ success: false, message: 'Only approved withdrawals can be completed.' });

    withdrawal.status               = 'Completed';
    withdrawal.completedAt          = new Date();
    withdrawal.processedAt          = new Date();
    withdrawal.transactionReference = transactionReference || '';
    if (adminNotes) withdrawal.adminNotes = adminNotes;
    await withdrawal.save();

    await AuditLog.create({
      adminId:    req.user._id,
      action:     'complete_withdrawal',
      targetType: 'withdrawal',
      targetId:   withdrawal._id,
      details:    `Withdrawal #${withdrawal._id} Completed. Ref: ${transactionReference || 'N/A'}`
    });

    res.json({ success: true, message: 'Withdrawal completed.', withdrawal });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = {
  getDailyLimit, createWithdrawal, getMyWithdrawals,
  getAllWithdrawals, reviewWithdrawal, completeWithdrawal
};
