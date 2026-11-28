const Withdrawal = require('../models/Withdrawal');
const Deposit = require('../models/Deposit');
const AuditLog = require('../models/AuditLog');

// ─── Helper: get daily withdrawal info ───────────────────────────────────────
const getDailyWithdrawalInfo = async (userId) => {
  // Total approved deposits
  const depositResult = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApproved = depositResult[0]?.total || 0;
  const dailyLimit = totalApproved * 0.20;

  // Start and end of today (UTC)
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  // Count Pending + Approved + Completed withdrawals today
  // (Pending is included to reserve the amount and prevent over-requesting)
  const withdrawnResult = await Withdrawal.aggregate([
    {
      $match: {
        userId,
        status: { $in: ['Pending', 'Approved', 'Completed'] },
        createdAt: { $gte: startOfDay, $lte: endOfDay }
      }
    },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const withdrawnToday = withdrawnResult[0]?.total || 0;
  const remaining = Math.max(0, dailyLimit - withdrawnToday);

  return { totalApproved, dailyLimit, withdrawnToday, remaining };
};

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const info = await getDailyWithdrawalInfo(req.user._id);
    res.json({ success: true, ...info });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── POST /api/withdrawals ────────────────────────────────────────────────────
const createWithdrawal = async (req, res) => {
  try {
    const { amount, cbeAccountNumber, cbeAccountHolder } = req.body;

    // Validate required fields
    if (!amount) {
      return res.status(400).json({ success: false, message: 'Withdrawal amount is required.' });
    }
    if (!cbeAccountNumber || !cbeAccountNumber.trim()) {
      return res.status(400).json({ success: false, message: 'CBE account number is required.' });
    }
    if (!cbeAccountHolder || !cbeAccountHolder.trim()) {
      return res.status(400).json({ success: false, message: 'CBE account holder name is required.' });
    }

    const requestedAmount = parseFloat(amount);
    if (isNaN(requestedAmount) || requestedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
    }

    // Backend daily limit check
    const { remaining, dailyLimit, totalApproved } = await getDailyWithdrawalInfo(req.user._id);

    if (totalApproved === 0) {
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first and wait for admin approval.'
      });
    }

    if (dailyLimit === 0) {
      return res.status(400).json({
        success: false,
        message: 'Your daily withdrawal limit is ETB 0. Please contact support.'
      });
    }

    if (requestedAmount > remaining) {
      return res.status(400).json({
        success: false,
        message: `Amount exceeds your daily withdrawal limit. Remaining: ETB ${remaining.toFixed(2)}`
      });
    }

    // Create withdrawal record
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

    // Populate userId for response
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

// ─── PATCH /api/withdrawals/:id/review (admin approve/reject) ────────────────
const reviewWithdrawal = async (req, res) => {
  try {
    const { action, adminNotes, rejectionReason } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action. Use approve or reject.' });
    }

    const withdrawal = await Withdrawal.findById(req.params.id).populate('userId', 'fullName phoneNumber');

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

    if (action === 'approve') {
      withdrawal.approvedAt = new Date();
    }
    if (action === 'reject') {
      withdrawal.rejectionReason = rejectionReason || adminNotes || '';
    }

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
      return res.status(400).json({ success: false, message: 'Only approved withdrawals can be marked as completed.' });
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
