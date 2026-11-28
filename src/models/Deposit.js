const mongoose = require('mongoose');

const depositSchema = new mongoose.Schema({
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
    required: [true, 'Payment method is required']
  },
  receiptImage: {
    url: { type: String, required: true },
    publicId: { type: String, required: true }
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
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  reviewedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

// Index for faster queries
depositSchema.index({ userId: 1, status: 1 });
depositSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Deposit', depositSchema);
