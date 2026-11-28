const mongoose = require('mongoose');

const withdrawalSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  amount: {
    type: Number,
    required: [true, 'Amount is required'],
    min: [1, 'Amount must be at least 1']
  },
  paymentMethod: {
    type: String,
    enum: ['Telebirr', 'CBE'],
    default: 'CBE'
  },
  // CBE account details (customer's own account)
  bankName: {
    type: String,
    default: 'Commercial Bank of Ethiopia (CBE)'
  },
  cbeAccountNumber: {
    type: String,
    required: [true, 'CBE account number is required'],
    trim: true
  },
  cbeAccountHolder: {
    type: String,
    required: [true, 'CBE account holder name is required'],
    trim: true
  },
  // Keep accountDetails for backward compatibility
  accountDetails: {
    type: String,
    default: ''
  },
  status: {
    type: String,
    enum: ['Pending', 'Approved', 'Rejected', 'Completed'],
    default: 'Pending'
  },
  adminNotes: {
    type: String,
    default: ''
  },
  rejectionReason: {
    type: String,
    default: ''
  },
  transactionReference: {
    type: String,
    default: ''
  },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  reviewedAt: {
    type: Date,
    default: null
  },
  approvedAt: {
    type: Date,
    default: null
  },
  completedAt: {
    type: Date,
    default: null
  },
  processedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

withdrawalSchema.index({ userId: 1, status: 1 });
withdrawalSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Withdrawal', withdrawalSchema);
