const mongoose = require("mongoose");

// A bag of pieces handed in to recycle (e.g. "RB-007"), filled at a
// boutique and sent to the recycling partner when full. The partner's
// certificate says what became of it.
const recycleBagSchema = new mongoose.Schema({
    ref: { type: String, required: true, unique: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    place: { type: String, default: '' },
    partner: { type: String, default: '' },
    partnerCity: { type: String, default: '' },
    capacity: { type: Number, default: 25 },
    status: { type: String, enum: ['open', 'sent', 'received', 'certified'], default: 'open', index: true },
    items: [{
        _id: false,
        request_id: { type: mongoose.Schema.Types.ObjectId, ref: 'CircularRequest' },
        ref: String,
        code: String,
        productName: String,
        image: String,
        weight: Number,
        materials: [String],
        at: { type: Date, default: Date.now },
        by: String
    }],
    sentAt: { type: Date, default: null },
    sentBy: { type: String, default: '' },
    receivedAt: { type: Date, default: null },
    certificate: {
        number: { type: String, default: '' },
        at: { type: Date, default: null },
        kg: { type: Number, default: 0 },
        output: { type: String, default: '' },
        text: { type: String, default: '' }
    },
    demo: { type: Boolean, default: false }
}, { timestamps: true });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(recycleBagSchema, 'secondlife');

module.exports = mongoose.model("RecycleBag", recycleBagSchema);
