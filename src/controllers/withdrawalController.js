const Withdrawal = require('../models/Withdrawal');
const Deposit    = require('../models/Deposit');
const AuditLog   = require('../models/AuditLog');
const { getCustomerFinancials } = require('../helpers/financials');

// ─── GET /api/withdrawals/limit ───────────────────────────────────────────────
const getDailyLimit = async (req, res) => {
  try {
    const fin = await getCustomerFinancials(req.user._id);
    res.json({
      success: true,
      totalApproved:        fin.totalApprovedDeposit,
      totalCompleted:       fin.totalWithdraw,
      remainingDeposit:     fin.remainingDeposit,
      maxWithdrawal:        fin.availableWithdrawal,
      availableNow:         fin.availableWithdrawal,   // = maxWithdrawal (shown to user)
      reservedAmount:       fin.reservedAmount,
      allowedNow:           fin.allowedNow,            // actual validated limit
      // backward-compat
      dailyLimit:  fin.availableWithdrawal,
      remaining:   fin.availableWithdrawal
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

    // ── Backend financial validation (single source of truth) ────────────────
    const fin = await getCustomerFinancials(req.user._id);

    if (fin.totalApprovedDeposit === 0)
      return res.status(400).json({
        success: false,
        message: 'You have no approved deposits. Please deposit funds first.'
      });

    if (fin.remainingDeposit === 0)
      return res.status(400).json({
        success: false,
        message: 'Your remaining deposit balance is zero. No withdrawal available.'
      });

    if (fin.availableWithdrawal === 0)
      return res.status(400).json({
        success: false,
        message: 'Your available withdrawal amount (20% of remaining deposit) is ETB 0.00.'
      });

    // Check against allowedNow: availableWithdrawal − reservedAmount
    // This prevents multiple pending requests from exceeding the 20% limit
    if (requestedAmount > fin.allowedNow)
      return res.status(400).json({
        success: false,
        message: `Amount exceeds your available limit. ` +
          `Max: ETB ${fin.availableWithdrawal.toFixed(2)} ` +
          `− Reserved: ETB ${fin.reservedAmount.toFixed(2)} ` +
          `= Allowed: ETB ${fin.allowedNow.toFixed(2)}`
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
      .sort({ createdAt: -1 })
      .lean(); // lean returns plain JS objects — all fields guaranteed

    // Ensure cbeAccountNumber and cbeAccountHolder are always present
    // by falling back to parsing legacy accountDetails field
    const enriched = withdrawals.map(w => {
      let cbeAccountNumber = w.cbeAccountNumber || '';
      let cbeAccountHolder = w.cbeAccountHolder || '';

      // Fallback: parse from legacy accountDetails "CBE | number | holder"
      if ((!cbeAccountNumber || !cbeAccountHolder) && w.accountDetails) {
        try {
          const parsed = JSON.parse(w.accountDetails);
          cbeAccountNumber = cbeAccountNumber || parsed.accountNumber || '';
          cbeAccountHolder = cbeAccountHolder || parsed.accountHolder || '';
        } catch {
          const parts = w.accountDetails.split('|').map(p => p.trim());
          cbeAccountNumber = cbeAccountNumber || parts[1] || '';
          cbeAccountHolder = cbeAccountHolder || parts[2] || '';
        }
      }

      return {
        ...w,
        cbeAccountNumber,
        cbeAccountHolder,
        bankName: w.bankName || 'Commercial Bank of Ethiopia (CBE)'
      };
    });

    res.json({ success: true, withdrawals: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── PATCH /api/withdrawals/:id/review (admin approve / reject) ───────────────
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
      return res.status(400).json({ success: false, message: 'This withdrawal has already been processed.' });

    const newStatus = action === 'approve' ? 'Approved' : 'Rejected';
    withdrawal.status       = newStatus;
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
