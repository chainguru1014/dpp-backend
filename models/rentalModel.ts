const mongoose = require("mongoose");

// A rental: one consumer, one or more pieces, a period. It starts as a
// request from the app (or is made in the boutique from the admin panel),
// is approved, handed over, worn, returned, checked and closed.
//   requested -> approved -> ready -> active -> return_planned -> inspection -> completed
//   requested -> declined;  requested | approved | ready -> cancelled
// "Overdue" is not a status: an active rental past `until`.
const rentalSchema = new mongoose.Schema({
    ref: { type: String, required: true, unique: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    consumer: {
        name: { type: String, default: '' },
        city: { type: String, default: '' },
        email: { type: String, default: '' },
        country: { type: String, default: '' }
    },
    items: [{
        _id: false,
        unit_id: { type: mongoose.Schema.Types.ObjectId, ref: 'RentalUnit', default: null },
        code: { type: String, default: '' },
        product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        productName: { type: String, default: '' },
        image: { type: String, default: '' },
        size: { type: String, default: '' },
        conditionOut: { type: String, default: '' },
        conditionBack: { type: String, default: '' },
        note: { type: String, default: '' },
        next: { type: String, default: '' },
        back: { type: Boolean, default: false }
    }],
    from: { type: Date, required: true },
    until: { type: Date, required: true },
    pickup: {
        how: { type: String, enum: ['boutique', 'courier'], default: 'boutique' },
        place: { type: String, default: '' },
        time: { type: String, default: '' },
        address: { type: String, default: '' }
    },
    returnTo: { type: String, default: '' },
    price: { type: Number, default: 0 },
    deposit: { type: Number, default: 0 },
    depositKept: { type: Number, default: 0 },
    keptFor: { type: String, default: '' },
    payment: { type: String, default: 'Card' },
    status: {
        type: String,
        enum: ['requested', 'approved', 'ready', 'active', 'return_planned', 'inspection', 'completed', 'declined', 'cancelled'],
        default: 'requested',
        index: true
    },
    source: { type: String, enum: ['app', 'boutique'], default: 'app' },
    message: { type: String, default: '' },
    declineReason: { type: String, default: '' },
    extension: {
        days: { type: Number, default: 0 },
        price: { type: Number, default: 0 },
        status: { type: String, default: '' },
        at: { type: Date, default: null }
    },
    problems: [{ _id: false, text: String, kind: String, at: { type: Date, default: Date.now } }],
    handover: {
        at: { type: Date, default: null },
        by: { type: String, default: '' },
        signedBy: { type: String, default: '' },
        photos: { type: [String], default: [] },
        condition: { type: String, default: '' }
    },
    returnPlan: {
        how: { type: String, default: '' },
        day: { type: Date, default: null },
        code: { type: String, default: '' }
    },
    returnCheck: {
        at: { type: Date, default: null },
        by: { type: String, default: '' }
    },
    buyAsked: { type: Date, default: null },
    messages: [{ _id: false, text: String, at: { type: Date, default: Date.now } }],
    history: [{
        _id: false,
        status: { type: String, default: '' },
        text: { type: String, default: '' },
        by: { type: String, default: '' },
        at: { type: Date, default: Date.now }
    }],
    demo: { type: Boolean, default: false }
}, { timestamps: true });

rentalSchema.index({ company_id: 1, status: 1, until: 1 });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(rentalSchema, 'rental');

module.exports = mongoose.model("Rental", rentalSchema);
