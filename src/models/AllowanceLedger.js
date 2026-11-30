const mongoose = require('mongoose');

const allowanceLedgerSchema = new mongoose.Schema({
  customerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  sourceDepositId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Deposit',
    required: true
  },
  sourceDepositOwnerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  referrerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  type: {
    type: String,
    enum: ['DIRECT_DEPOSIT', 'INVITATION'],
    required: true
  },
  percentage: {
    type: Number,
    required: true
  },
  sourceDepositAmount: {
    type: Number,
    required: true
  },
  allowanceAmount: {
    type: Number,
    required: true
  },
  approvalTimestamp: {
    type: Date,
    required: true
  },
  windowStart: {
    type: Date,
    required: true
  },
  windowEnd: {
    type: Date,
    required: true
  },
  status: {
    type: String,
    enum: ['ACTIVE', 'EXPIRED', 'CONSUMED'],
    default: 'ACTIVE'
  },
  consumedByWithdrawalId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Withdrawal',
    default: null
  }
}, { timestamps: true });

// Prevent duplicate credits for the same deposit + type + customer
allowanceLedgerSchema.index(
  { sourceDepositId: 1, type: 1, customerId: 1 },
  { unique: true }
);
allowanceLedgerSchema.index({ customerId: 1, status: 1 });
allowanceLedgerSchema.index({ windowEnd: 1 });

module.exports = mongoose.model('AllowanceLedger', allowanceLedgerSchema);
