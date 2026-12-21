const mongoose = require("mongoose");

// Pieces sent together to a cleaning or repair partner ("CB-117", "RP-042").
// Staff scan them into the bag; when they come back each one is scanned again.
const cleaningBatchSchema = new mongoose.Schema({
    ref: { type: String, required: true, unique: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    kind: { type: String, enum: ['cleaning', 'repair'], default: 'cleaning' },
    partner: { type: String, default: '' },
    from: { type: String, default: '' },
    pickupAt: { type: Date, default: null },
    backBy: { type: Date, default: null },
    note: { type: String, default: '' },
    status: { type: String, enum: ['to_send', 'sent', 'completed'], default: 'to_send', index: true },
    sentAt: { type: Date, default: null },
    sentBy: { type: String, default: '' },
    completedAt: { type: Date, default: null },
    costEach: { type: Number, default: 19 },
    items: [{
        _id: false,
        unit_id: { type: mongoose.Schema.Types.ObjectId, ref: 'RentalUnit' },
        code: { type: String, default: '' },
        productName: { type: String, default: '' },
        image: { type: String, default: '' },
        size: { type: String, default: '' },
        reason: { type: String, default: 'Cleaning' },
        // null: not back yet; 'back': clean and checked; 'not_back'
        result: { type: String, default: null },
        resultNote: { type: String, default: '' },
        cleanerSays: { type: String, default: '' },
        decision: { type: String, default: '' },
        scannedAt: { type: Date, default: null },
        scannedBy: { type: String, default: '' }
    }],
    demo: { type: Boolean, default: false }
}, { timestamps: true });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(cleaningBatchSchema, 'rental');

module.exports = mongoose.model("CleaningBatch", cleaningBatchSchema);
