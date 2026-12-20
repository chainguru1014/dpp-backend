const mongoose = require("mongoose");

// A house's rental settings: its places, cleaning partners, prices and fees.
const rentalSettingsSchema = new mongoose.Schema({
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    places: [{ _id: false, name: String, city: String, spots: [String] }],
    partners: [{ _id: false, name: String, city: String, kind: { type: String, default: 'cleaning' } }],
    prices: [{ _id: false, product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, name: String, p4: Number, p8: Number, deposit: Number }],
    fees: {
        late: { type: Number, default: 25 },
        stain: { type: Number, default: 45 },
        courier: { type: Number, default: 15 },
        cleaning: { type: Number, default: 19 }
    },
    rules: {
        cleanEvery: { type: Boolean, default: true },
        photos: { type: Boolean, default: true },
        retireAfter30: { type: Boolean, default: false }
    },
    messages: {
        dayBefore: { type: Boolean, default: true },
        late: { type: Boolean, default: true },
        notBack: { type: Boolean, default: true },
        extend: { type: Boolean, default: true },
        buy: { type: Boolean, default: true },
        fewFree: { type: Boolean, default: true }
    },
    demoSeeded: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model("RentalSettings", rentalSettingsSchema);
