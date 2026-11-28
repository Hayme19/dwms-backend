const Withdrawal = require('../models/Withdrawal');
const Deposit = require('../models/Deposit');
const AuditLog = require('../models/AuditLog');

// Helper: get daily withdrawal info for a user
const getDailyWithdrawalInfo = async (userId) => {
  // Total approved deposits
  const depositResult = await Deposit.aggregate([
    { $match: { userId, status: 'Approved' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalApproved = depositResult[0]?.total || 0;
  const dailyLimit = totalApproved * 0.20;

  // Withdrawn today (Approved or Completed)
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const withdrawnResult = await Withdrawal.aggregate([
    {
      $match: {
        userId,
        status: { $in: ['Approved', 'Completed'] },
        createdAt: { $gte: startOfDay, $lte: endOfDay }
      }
    },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const withdrawnToday = withdrawnResult[0]?.total || 0;
  const remaining = Math.max(0, dailyLimit - withdrawnToday);

  return { totalApproved, dailyLimit, withdrawnToday, remaining };
};

// @GET /api/withdrawals/limit — customer checks daily limit
const getDailyLimit = async (req, res) => {
  try {
    const info = await getDailyWithdrawalInfo(req.user._id);
    res.json({ success: true, ...info });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @POST /api/withdrawals — customer submits withdrawal
const createWithdrawal = async (req, res) => {
  try {
    const { amount, paymentMethod, accountDetails } = req.body;

    if (!amount || !paymentMethod || !accountDetails) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }

    const requestedAmount = parseFloat(amount);
    if (requestedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
    }

    if (!['Telebirr', 'CBE'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payment method.' });
    }

    // Check daily limit
    const { remaining, dailyLimit, totalApproved } = await getDailyWithdrawalInfo(req.user._id);

    if (totalApproved === 0) {
      return res.status(400).json({ success: false, message: 'You have no approved deposits. Please deposit funds first.' });
    }

    if (requestedAmount > remaining) {
      return res.status(400).json({
        success: false,
        message: `Amount exceeds your daily withdrawal limit. Remaining: ETB ${remaining.toFixed(2)}`
      });
    }

    const withdrawal = await Withdrawal.create({
      userId: req.user._id,
      amount: requestedAmount,
      paymentMethod,
      accountDetails,
      status: 'Pending'
    });

    res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted. Awaiting admin approval.',
      withdrawal
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/withdrawals/my — customer views own withdrawals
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

// @GET /api/withdrawals — admin views all withdrawals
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

// @PATCH /api/withdrawals/:id/review — admin approves or rejects
const reviewWithdrawal = async (req, res) => {
  try {
    const { action, adminNotes } = req.body;
    const withdrawal = await Withdrawal.findById(req.params.id).populate('userId', 'fullName phoneNumber');

    if (!withdrawal) {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }

    if (withdrawal.status !== 'Pending') {
      return res.status(400).json({ success: false, message: 'This withdrawal has already been processed.' });
    }

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action.' });
    }

    // Verify 20% daily limit compliance when approving
    if (action === 'approve') {
      const info = await getDailyWithdrawalInfo(withdrawal.userId._id);
      if (withdrawal.amount > info.dailyLimit) {
        return res.status(400).json({
          success: false,
          message: `This withdrawal exceeds the customer's daily 20% limit of ETB ${info.dailyLimit.toFixed(2)}.`
        });
      }
    }

    const newStatus = action === 'approve' ? 'Approved' : 'Rejected';

    withdrawal.status = newStatus;
    withdrawal.adminNotes = adminNotes || '';
    withdrawal.reviewedBy = req.user._id;
    withdrawal.reviewedAt = new Date();
    if (action === 'approve') withdrawal.processedAt = new Date();
    await withdrawal.save();

    await AuditLog.create({
      adminId: req.user._id,
      action: `${action}_withdrawal`,
      targetType: 'withdrawal',
      targetId: withdrawal._id,
      details: `Withdrawal #${withdrawal._id} ${newStatus} by admin ${req.user.fullName}`
    });

    res.json({ success: true, message: `Withdrawal ${newStatus} successfully.`, withdrawal });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @PATCH /api/withdrawals/:id/complete — admin marks withdrawal as completed
const completeWithdrawal = async (req, res) => {
  try {
    const withdrawal = await Withdrawal.findById(req.params.id);

    if (!withdrawal) {
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }

    if (withdrawal.status !== 'Approved') {
      return res.status(400).json({ success: false, message: 'Only approved withdrawals can be marked as completed.' });
    }

    withdrawal.status = 'Completed';
    await withdrawal.save();

    await AuditLog.create({
      adminId: req.user._id,
      action: 'complete_withdrawal',
      targetType: 'withdrawal',
      targetId: withdrawal._id,
      details: `Withdrawal #${withdrawal._id} marked as Completed`
    });

    res.json({ success: true, message: 'Withdrawal marked as completed.', withdrawal });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getDailyLimit, createWithdrawal, getMyWithdrawals, getAllWithdrawals, reviewWithdrawal, completeWithdrawal };
