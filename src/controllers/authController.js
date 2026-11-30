const jwt = require('jsonwebtoken');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');

// Generate JWT
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d'
  });
};

// @POST /api/auth/register/customer
const registerCustomer = async (req, res) => {
  try {
    const { fullName, phoneNumber, password } = req.body;

    if (!fullName || !phoneNumber || !password) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    }

    const existing = await User.findOne({ phoneNumber });
    if (existing) {
      return res.status(400).json({ success: false, message: 'Phone number already registered.' });
    }

    // Optional invitation code — look up referrer, ignore silently if not found
    const rawCode = req.body.invitationCode || req.query.invitationCode;
    const createData = { fullName, phoneNumber, password, role: 'customer' };
    if (rawCode) {
      const referrer = await User.findOne({ invitationCode: rawCode.trim() });
      if (referrer) {
        createData.referredBy = referrer._id;
      }
    }

    const user = await User.create(createData);
    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: 'Customer account created successfully.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        phoneNumber: user.phoneNumber,
        role: user.role
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @POST /api/auth/register/admin
const registerAdmin = async (req, res) => {
  try {
    const { fullName, phoneNumber, password, adminCode } = req.body;

    if (!fullName || !phoneNumber || !password || !adminCode) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }

    if (adminCode !== process.env.ADMIN_REGISTRATION_CODE) {
      return res.status(403).json({ success: false, message: 'Invalid administrator registration code.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    }

    const existing = await User.findOne({ phoneNumber });
    if (existing) {
      return res.status(400).json({ success: false, message: 'Phone number already registered.' });
    }

    const user = await User.create({ fullName, phoneNumber, password, role: 'admin' });
    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: 'Administrator account created successfully.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        phoneNumber: user.phoneNumber,
        role: user.role
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @POST /api/auth/login
const login = async (req, res) => {
  try {
    const { phoneNumber, password, role } = req.body;

    if (!phoneNumber || !password || !role) {
      return res.status(400).json({ success: false, message: 'Phone number, password and role are required.' });
    }

    const user = await User.findOne({ phoneNumber, role, isActive: true }).select('+password');

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid phone number or password.' });
    }

    // Log admin login
    if (user.role === 'admin') {
      await AuditLog.create({
        adminId: user._id,
        action: 'login',
        targetType: 'system',
        details: `Admin ${user.fullName} logged in`
      });
    }

    const token = generateToken(user._id);

    res.json({
      success: true,
      message: 'Login successful.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        phoneNumber: user.phoneNumber,
        role: user.role
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @POST /api/auth/logout
const logout = async (req, res) => {
  try {
    if (req.user && req.user.role === 'admin') {
      await AuditLog.create({
        adminId: req.user._id,
        action: 'logout',
        targetType: 'system',
        details: `Admin ${req.user.fullName} logged out`
      });
    }
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @GET /api/auth/me
const getMe = async (req, res) => {
  res.json({ success: true, user: req.user });
};

// @POST /api/auth/change-password
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword)
      return res.status(400).json({ success: false, message: 'Both current and new password are required.' });
    if (newPassword.length < 6)
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });

    const user = await User.findById(req.user._id).select('+password');
    if (!user || !(await user.comparePassword(currentPassword)))
      return res.status(401).json({ success: false, message: 'Current password is incorrect.' });

    user.password = newPassword;
    await user.save();

    res.json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { registerCustomer, registerAdmin, login, logout, getMe, changePassword };
