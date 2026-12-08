const mongoose = require("mongoose");

// A shopper sign-up in progress (client 2026-12-08: only an email whose
// code was verified is stored as a User). Holds only the email code; the
// User is created when POST /auth/otp/verify accepts the code.
const consumerSignupSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    otpCode: { type: String, select: false },
    otpExpiresAt: { type: Date },
    otpAttempts: { type: Number, default: 0 },
    otpResendAt: { type: Date },
    emailVerified: { type: Boolean, default: false },
    // Unfinished sign-ups clear themselves after a day.
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 }
});

module.exports = mongoose.model("ConsumerSignup", consumerSignupSchema);
