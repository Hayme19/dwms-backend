const Withdrawal = require('../models/Withdrawal');
const Deposit    = require('../models/Deposit');
const AuditLog   = require('../models/AuditLog');
const { getCustomerFinancials, getWithdrawalCooldown, getWithdrawalLockStatus } = require('../helpers/financials');

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const fin      = await getCustomerFinancials(req.user._id);
    const cooldown = await getWithdrawalLockStatus(req.user._id);

    res.json({
      success: true,
      totalApprovedDeposit:   fin.totalApprovedDeposit,
      totalCompletedWithdraw: fin.totalCompletedWithdraw,
      dailyWithdrawalLimit:   fin.dailyWithdrawalLimit,
      directAllowance:        fin.directAllowance,
      invitationAllowance:    fin.invitationAllowance,
      totalAllowance:         fin.totalAllowance,
      reservedAmount:         fin.reservedAmount,
      availableNow:           fin.availableNow,
      canWithdraw:            cooldown.canWithdraw,
      lockedAt:               cooldown.lockedAt,
      lockUntil:              cooldown.lockUntil,
      lastCompletedAt:        cooldown.lockedAt,  // backward compat alias
      nextEligibleAt:         cooldown.nextEligibleAt,
      hoursRemaining:         cooldown.hoursRemaining,
      minutesRemaining:       cooldown.minutesRemaining,
      secondsRemaining:       cooldown.secondsRemaining,
      // backward compat
      maxWithdrawal:  fin.dailyWithdrawalLimit,
      remaining:      fin.availableNow,
      dailyLimit:     fin.dailyWithdrawalLimit
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── POST /api/withdrawals ────────────────────────────────────────────────────
const createWithdrawal = async (req, res) => {
  try {
    const { amount, cbeAccountNumber, cbeAccountHolder } = req.body;

    if (!amount)
      return res.status(400).json({ success: false, message: 'Withdrawal amount is required.' });
    if (!cbeAccountNumber?.trim())
      return res.status(400).json({ success: false, message: 'CBE account number is required.' });
    if (!cbeAccountHolder?.trim())
      return res.status(400).json({ success: false, message: 'CBE account holder name is required.' });

    const requestedAmount = parseFloat(amount);
    if (isNaN(requestedAmount) || requestedAmount <= 0)
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });

    // ── 24-hour rolling cooldown check (starts from last withdrawal REQUEST) ─
    const cooldown = await getWithdrawalLockStatus(req.user._id);
    if (!cooldown.canWithdraw) {
      return res.status(429).json({
        success: false,
        message: `You can only submit one withdrawal every 24 hours after submitting a request. ` +
          `Next eligible: ${new Date(cooldown.nextEligibleAt).toLocaleString()} ` +
          `(${cooldown.hoursRemaining}h ${cooldown.minutesRemaining}m remaining).`,
        nextEligibleAt:   cooldown.nextEligibleAt,
        hoursRemaining:   cooldown.hoursRemaining,
        minutesRemaining: cooldown.minutesRemaining,
        secondsRemaining: cooldown.secondsRemaining
      });
    }

    // ── Financial validation ──────────────────────────────────────────────────
    const fin = await getCustomerFinancials(req.user._id);

    if (fin.totalApprovedDeposit === 0)
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first.'
      });

    if (fin.totalAllowance === 0)
      return res.status(400).json({
        success: false,
        message: 'Your withdrawal allowance is ETB 0.00. No approved deposits have generated allowances yet.'
      });

    if (requestedAmount > fin.totalAllowance)
      return res.status(400).json({
        success: false,
        message: `Amount exceeds your total withdrawal allowance of ETB ${fin.totalAllowance.toFixed(2)}.`
      });

    if (requestedAmount > fin.availableNow)
      return res.status(400).json({
        success: false,
        message: `Amount exceeds available funds. ` +
          `Allowance: ETB ${fin.totalAllowance.toFixed(2)}, ` +
          `Reserved: ETB ${fin.reservedAmount.toFixed(2)}, ` +
          `Available: ETB ${fin.availableNow.toFixed(2)}.`
      });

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

    // ── Upsert WithdrawalLock: 24-hour lock starts at request submission ──────
    const WithdrawalLock = require('../models/WithdrawalLock');
    const lockNow = new Date();
    await WithdrawalLock.findOneAndUpdate(
      { userId: req.user._id },
      {
        userId: req.user._id,
        lockedAt: lockNow,
        lockUntil: new Date(lockNow.getTime() + 24 * 60 * 60 * 1000),
        lastWithdrawalRequestId: withdrawal._id
      },
      { upsert: true, new: true }
    );

    await withdrawal.populate('userId', 'fullName phoneNumber');

    res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted. Awaiting admin approval.',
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
      .sort({ createdAt: -1 })
      .lean();

    // Ensure CBE fields always present (legacy fallback)
    const enriched = withdrawals.map(w => {
      let cbeAccountNumber = w.cbeAccountNumber || '';
      let cbeAccountHolder = w.cbeAccountHolder || '';
      if ((!cbeAccountNumber || !cbeAccountHolder) && w.accountDetails) {
        try {
          const p = JSON.parse(w.accountDetails);
          cbeAccountNumber = cbeAccountNumber || p.accountNumber || '';
          cbeAccountHolder = cbeAccountHolder || p.accountHolder || '';
        } catch {
          const parts = (w.accountDetails || '').split('|').map(s => s.trim());
          cbeAccountNumber = cbeAccountNumber || parts[1] || '';
          cbeAccountHolder = cbeAccountHolder || parts[2] || '';
        }
      }
      return { ...w, cbeAccountNumber, cbeAccountHolder,
        bankName: w.bankName || 'Commercial Bank of Ethiopia (CBE)' };
    });

    res.json({ success: true, withdrawals: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/review (admin) ───────────────────────────────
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

    const newStatus = action === 'approve' ? 'Approved' : 'Rejected';
    withdrawal.status       = newStatus;
    withdrawal.adminNotes   = adminNotes || '';
    withdrawal.reviewedBy   = req.user._id;
    withdrawal.reviewedAt   = new Date();
    if (action === 'approve') withdrawal.approvedAt      = new Date();
    if (action === 'reject')  withdrawal.rejectionReason = rejectionReason || adminNotes || '';
    await withdrawal.save();

    await AuditLog.create({
      adminId: req.user._id, action: `${action}_withdrawal`,
      targetType: 'withdrawal', targetId: withdrawal._id,
      details: `Withdrawal #${withdrawal._id} ${newStatus} by ${req.user.fullName}`
    });

    res.json({ success: true, message: `Withdrawal ${newStatus}.`, withdrawal });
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
      adminId: req.user._id, action: 'complete_withdrawal',
      targetType: 'withdrawal', targetId: withdrawal._id,
      details: `Withdrawal #${withdrawal._id} Completed. Ref: ${transactionReference || 'N/A'}`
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
