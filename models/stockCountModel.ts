const mongoose = require("mongoose");

// A stock count at one place: what staff scanned against what should be there.
const stockCountSchema = new mongoose.Schema({
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    place: { type: String, default: '' },
    by: { type: String, default: '' },
    expected: { type: Number, default: 0 },
    found: { type: [String], default: [] },
    missing: [{ _id: false, code: String, productName: String, size: String, lastSeen: String }],
    notExpected: [{ _id: false, code: String, productName: String, size: String, belongs: String }],
    demo: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model("StockCount", stockCountSchema);
