const Deposit = require('../models/Deposit');
const AuditLog = require('../models/AuditLog');

// @POST /api/deposits — customer submits deposit
const createDeposit = async (req, res) => {
  try {
    const { amount, paymentMethod } = req.body;

    if (!amount || !paymentMethod) {
      return res.status(400).json({ success: false, message: 'Amount and payment method are required.' });
    }

    if (parseFloat(amount) <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
    }

    if (!['Telebirr', 'CBE'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payment method.' });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Receipt image is required.' });
    }

    const deposit = await Deposit.create({
      userId: req.user._id,
      amount: parseFloat(amount),
      paymentMethod,
      receiptImage: {
        url: req.file.path,
        publicId: req.file.filename
      },
      status: 'Pending'
    });

    res.status(201).json({
      success: true,
      message: 'Deposit request submitted. Awaiting admin approval.',
      deposit
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/deposits/my — customer views own deposits
const getMyDeposits = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = { userId: req.user._id };
    if (status) filter.status = status;

    const deposits = await Deposit.find(filter).sort({ createdAt: -1 });

    res.json({ success: true, deposits });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/deposits/summary — customer gets deposit summary
const getDepositSummary = async (req, res) => {
  try {
    const result = await Deposit.aggregate([
      { $match: { userId: req.user._id, status: 'Approved' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);

    const totalApproved = result[0]?.total || 0;

    res.json({ success: true, totalApproved });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/deposits — admin views all deposits
const getAllDeposits = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;

    const deposits = await Deposit.find(filter)
      .populate('userId', 'fullName phoneNumber')
      .populate('reviewedBy', 'fullName')
      .sort({ createdAt: -1 });

    res.json({ success: true, deposits });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @PATCH /api/deposits/:id/review — admin approves or rejects deposit
const reviewDeposit = async (req, res) => {
  try {
    const { action, adminNotes } = req.body;
    const deposit = await Deposit.findById(req.params.id);

    if (!deposit) {
      return res.status(404).json({ success: false, message: 'Deposit not found.' });
    }

    if (deposit.status !== 'Pending') {
      return res.status(400).json({ success: false, message: 'This deposit has already been processed.' });
    }

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action.' });
    }

    const newStatus = action === 'approve' ? 'Approved' : 'Rejected';

    deposit.status = newStatus;
    deposit.adminNotes = adminNotes || '';
    deposit.reviewedBy = req.user._id;
    deposit.reviewedAt = new Date();
    await deposit.save();

    await AuditLog.create({
      adminId: req.user._id,
      action: `${action}_deposit`,
      targetType: 'deposit',
      targetId: deposit._id,
      details: `Deposit #${deposit._id} ${newStatus} by admin ${req.user.fullName}`
    });

    res.json({ success: true, message: `Deposit ${newStatus} successfully.`, deposit });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @PATCH /api/deposits/:id/complete — admin marks deposit as completed
const completeDeposit = async (req, res) => {
  try {
    const deposit = await Deposit.findById(req.params.id);

    if (!deposit) {
      return res.status(404).json({ success: false, message: 'Deposit not found.' });
    }

    if (deposit.status !== 'Approved') {
      return res.status(400).json({ success: false, message: 'Only approved deposits can be marked as completed.' });
    }

    deposit.status = 'Completed';
    await deposit.save();

    await AuditLog.create({
      adminId: req.user._id,
      action: 'complete_deposit',
      targetType: 'deposit',
      targetId: deposit._id,
      details: `Deposit #${deposit._id} marked as Completed`
    });

    res.json({ success: true, message: 'Deposit marked as completed.', deposit });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { createDeposit, getMyDeposits, getDepositSummary, getAllDeposits, reviewDeposit, completeDeposit };
