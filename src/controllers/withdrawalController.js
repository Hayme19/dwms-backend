const Withdrawal = require('../models/Withdrawal');
const Deposit    = require('../models/Deposit');
const AuditLog   = require('../models/AuditLog');

// ══════════════════════════════════════════════════════════════════════════════
// Helper: calculate a customer's withdrawal limit info
//
// SYSTEM FORMULA (as required):
//
//   Step 1: totalApproved        = SUM of all Approved deposits        (historical, never decreases)
//   Step 2: totalCompleted       = SUM of all Completed withdrawals
//   Step 3: remainingDeposit     = totalApproved − totalCompleted
//   Step 4: maxWithdrawal        = remainingDeposit × 20%              ← MAX WITHDRAWAL
//   Step 5: reservedAmount       = SUM of Pending + Approved withdrawals (not yet Completed)
//   Step 6: availableNow         = maxWithdrawal − reservedAmount      ← AVAILABLE RIGHT NOW
//
// ══════════════════════════════════════════════════════════════════════════════
const getWithdrawalInfo = async (userId) => {
  // ─── Step 1: Total approved deposits (historical — never decreases) ───────
  const depResult = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApproved = depResult[0]?.total || 0;

  // ─── Step 2: Total COMPLETED withdrawals only ─────────────────────────────
  const compResult = await Withdrawal.aggregate([
    { $match: { userId, status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalCompleted = compResult[0]?.total || 0;

  // ─── Step 3: Remaining deposit = Approved deposits − Completed withdrawals ─
  const remainingDeposit = Math.max(0, totalApproved - totalCompleted);

  // ─── Step 4: MAX WITHDRAWAL = Remaining Deposit × 20% ─────────────────────
  const maxWithdrawal = remainingDeposit * 0.20;

  // ─── Step 5: Reserved amount = Pending + Approved withdrawals (not Completed) ─
  //    These "lock" part of the limit so the customer cannot over-request.
  const reservedResult = await Withdrawal.aggregate([
    { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = reservedResult[0]?.total || 0;

  // ─── Step 6: AVAILABLE RIGHT NOW = Max Withdrawal − Reserved Amount ───────
  const availableNow = Math.max(0, maxWithdrawal - reservedAmount);

  return {
    totalApproved,
    totalCompleted,
    remainingDeposit,
    maxWithdrawal,        // = remainingDeposit × 20%
    reservedAmount,
    availableNow          // = maxWithdrawal − reservedAmount
  };
};

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const userId = req.user._id;

    // Total approved deposits
    const depResult = await Deposit.aggregate([
      { $match: { userId, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalApproved = depResult[0]?.total || 0;

    // Total completed withdrawals
    const compResult = await Withdrawal.aggregate([
      { $match: { userId, status: 'Completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalCompleted = compResult[0]?.total || 0;

    // Remaining deposit = approved − completed
    const remainingDeposit = Math.max(0, totalApproved - totalCompleted);

    // Max Withdrawal = Available Right Now = Remaining Deposit × 20%
    // Both values are ALWAYS equal
    const maxWithdrawal = remainingDeposit * 0.20;
    const availableNow  = maxWithdrawal;

    res.json({
      success: true,
      totalApproved,
      totalCompleted,
      remainingDeposit,
      maxWithdrawal,
      availableNow,
      // backward compat
      dailyLimit:    maxWithdrawal,
      remaining:     availableNow,
      reservedAmount: 0,
      withdrawnToday: 0
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── POST /api/withdrawals ────────────────────────────────────────────────────
const createWithdrawal = async (req, res) => {
  try {
    const { amount, cbeAccountNumber, cbeAccountHolder } = req.body;

    if (!amount) {
      return res.status(400).json({ success: false, message: 'Withdrawal amount is required.' });
    }
    if (!cbeAccountNumber?.trim()) {
      return res.status(400).json({ success: false, message: 'CBE account number is required.' });
    }
    if (!cbeAccountHolder?.trim()) {
      return res.status(400).json({ success: false, message: 'CBE account holder name is required.' });
    }

    const requestedAmount = parseFloat(amount);
    if (isNaN(requestedAmount) || requestedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
    }

    // Backend validation — simple formula: Remaining Deposit × 20%
    const depRes = await Deposit.aggregate([
      { $match: { userId: req.user._id, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalApproved = depRes[0]?.total || 0;

    const compRes = await Withdrawal.aggregate([
      { $match: { userId: req.user._id, status: 'Completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalCompleted = compRes[0]?.total || 0;

    const remainingDeposit = Math.max(0, totalApproved - totalCompleted);
    const maxWithdrawal    = remainingDeposit * 0.20;  // = availableNow

    if (totalApproved === 0) {
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first.'
      });
    }
    if (remainingDeposit === 0) {
      return res.status(400).json({
        success: false,
        message: 'Your remaining deposit balance is zero. No withdrawal available.'
      });
    }
    if (requestedAmount > maxWithdrawal) {
      return res.status(400).json({
        success: false,
        message: `Amount exceeds maximum withdrawal. Available: ETB ${maxWithdrawal.toFixed(2)}`
      });
    }

    const withdrawal = await Withdrawal.create({
      userId:           req.user._id,
      amount:           requestedAmount,
      paymentMethod:    'CBE',
      bankName:         'Commercial Bank of Ethiopia (CBE)',
      cbeAccountNumber: cbeAccountNumber.trim(),
      cbeAccountHolder: cbeAccountHolder.trim(),
      accountDetails:   `CBE | ${cbeAccountNumber.trim()} | ${cbeAccountHolder.trim()}`,
      status:           'Pending'
    });

    await withdrawal.populate('userId', 'fullName phoneNumber');

    res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted successfully. Awaiting admin approval.',
      withdrawal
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
      .sort({ createdAt: -1 });

    res.json({ success: true, withdrawals });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/review (admin approve/reject) ─────────────────
const reviewWithdrawal = async (req, res) => {
  try {
    const { action, adminNotes, rejectionReason } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action.' });
    }

    const withdrawal = await Withdrawal.findById(req.params.id)
      .populate('userId', 'fullName phoneNumber');

    if (!withdrawal) {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (withdrawal.status !== 'Pending') {
      return res.status(400).json({ success: false, message: 'This withdrawal has already been processed.' });
    }

    const newStatus = action === 'approve' ? 'Approved' : 'Rejected';

    withdrawal.status       = newStatus;
    withdrawal.adminNotes   = adminNotes || '';
    withdrawal.reviewedBy   = req.user._id;
    withdrawal.reviewedAt   = new Date();
    if (action === 'approve') withdrawal.approvedAt    = new Date();
    if (action === 'reject')  withdrawal.rejectionReason = rejectionReason || adminNotes || '';

    await withdrawal.save();

    await AuditLog.create({
      adminId:    req.user._id,
      action:     `${action}_withdrawal`,
      targetType: 'withdrawal',
      targetId:   withdrawal._id,
      details:    `Withdrawal #${withdrawal._id} ${newStatus} by admin ${req.user.fullName}`
    });

    res.json({ success: true, message: `Withdrawal ${newStatus} successfully.`, withdrawal });
  } catch (err) {
    console.error('reviewWithdrawal error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/complete (admin mark completed) ───────────────
const completeWithdrawal = async (req, res) => {
  try {
    const { transactionReference, adminNotes } = req.body;

    const withdrawal = await Withdrawal.findById(req.params.id);
    if (!withdrawal) {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }
    if (withdrawal.status !== 'Approved') {
      return res.status(400).json({
        success: false,
        message: 'Only approved withdrawals can be marked as completed.'
      });
    }

    withdrawal.status               = 'Completed';
    withdrawal.completedAt          = new Date();
    withdrawal.processedAt          = new Date();
    withdrawal.transactionReference = transactionReference || '';
    withdrawal.adminNotes           = adminNotes || withdrawal.adminNotes;

    await withdrawal.save();

    await AuditLog.create({
      adminId:    req.user._id,
      action:     'complete_withdrawal',
      targetType: 'withdrawal',
      targetId:   withdrawal._id,
      details:    `Withdrawal #${withdrawal._id} marked Completed. Ref: ${transactionReference || 'N/A'}`
    });

    res.json({ success: true, message: 'Withdrawal marked as completed.', withdrawal });
  } catch (err) {
    console.error('completeWithdrawal error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = {
  getDailyLimit,
  createWithdrawal,
  getMyWithdrawals,
  getAllWithdrawals,
  reviewWithdrawal,
  completeWithdrawal
};
