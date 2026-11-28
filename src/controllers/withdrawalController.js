const Withdrawal = require('../models/Withdrawal');
const Deposit    = require('../models/Deposit');
const AuditLog   = require('../models/AuditLog');

// ─────────────────────────────────────────────────────────────────────────────
// Helper: calculate a customer's withdrawal limit info
//
// Formula:
//   totalApproved        = SUM of Approved deposits
//   totalCompleted       = SUM of Completed withdrawals
//   remainingDeposit     = totalApproved − totalCompleted
//   maxWithdrawal        = remainingDeposit × 20%
//   reservedToday        = SUM of Pending+Approved withdrawals (not yet Completed)
//                          → these "lock" part of the limit
//   availableNow         = maxWithdrawal − reservedToday
// ─────────────────────────────────────────────────────────────────────────────
const getWithdrawalInfo = async (userId) => {
  // 1. Total approved deposits (historical — never decreases)
  const depResult = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApproved = depResult[0]?.total || 0;

  // 2. Total COMPLETED withdrawals
  const compResult = await Withdrawal.aggregate([
    { $match: { userId, status: 'Completed' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalCompleted = compResult[0]?.total || 0;

  // 3. Remaining deposit = approved − completed
  const remainingDeposit = Math.max(0, totalApproved - totalCompleted);

  // 4. Max withdrawal this period = 20% of remaining deposit
  const maxWithdrawal = remainingDeposit * 0.20;

  // 5. Reserved = Pending + Approved (submitted but not yet Completed)
  //    These count against the limit to prevent over-requesting
  const reservedResult = await Withdrawal.aggregate([
    { $match: { userId, status: { $in: ['Pending', 'Approved'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const reservedAmount = reservedResult[0]?.total || 0;

  // 6. Available now = maxWithdrawal − reserved
  const availableNow = Math.max(0, maxWithdrawal - reservedAmount);

  return {
    totalApproved,
    totalCompleted,
    remainingDeposit,
    maxWithdrawal,
    reservedAmount,
    availableNow
  };
};

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const info = await getWithdrawalInfo(req.user._id);
    res.json({ success: true, ...info });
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

    // Backend validation using new formula
    const info = await getWithdrawalInfo(req.user._id);

    if (info.totalApproved === 0) {
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first.'
      });
    }

    if (info.remainingDeposit === 0) {
      return res.status(400).json({
        success: false,
        message: 'Your remaining deposit balance is zero. No withdrawal available.'
      });
    }

    if (info.maxWithdrawal === 0) {
      return res.status(400).json({
        success: false,
        message: 'Your maximum withdrawal amount is ETB 0.00.'
      });
    }

    if (requestedAmount > info.availableNow) {
      return res.status(400).json({
        success: false,
        message: `Amount exceeds available withdrawal limit. Available: ETB ${info.availableNow.toFixed(2)}`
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
