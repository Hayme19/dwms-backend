const mongoose = require('mongoose');

const withdrawalLockSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  lockedAt: {
    type: Date,
    required: true
  },
  lockUntil: {
    type: Date,
    required: true
  },
  lastWithdrawalRequestId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Withdrawal',
    default: null
  }
});

module.exports = mongoose.model('WithdrawalLock', withdrawalLockSchema);
