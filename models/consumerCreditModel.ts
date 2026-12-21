const mongoose = require("mongoose");

// A consumer's credit with a house: store credit from selling a piece back
// (kind "credit") and recycling vouchers (kind "voucher", one code each).
const consumerCreditSchema = new mongoose.Schema({
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    house: { type: String, default: '' },
    kind: { type: String, enum: ['credit', 'voucher'], required: true },
    amount: { type: Number, default: 0 },
    code: { type: String, default: '' },
    ref: { type: String, default: '' },
    text: { type: String, default: '' },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    demo: { type: Boolean, default: false }
}, { timestamps: true });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(consumerCreditSchema, 'secondlife');

module.exports = mongoose.model("ConsumerCredit", consumerCreditSchema);
