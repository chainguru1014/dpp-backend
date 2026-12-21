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
    // Repair, resell and recycle (Second life settings, design A79).
    secondLife: {
        repair: {
            enabled: { type: Boolean, default: true },
            atelier: { type: String, default: '' },
            quoteWithinDays: { type: Number, default: 2 },
            readyDays: { type: Number, default: 10 },
            courier: { type: Boolean, default: true }
        },
        resale: {
            enabled: { type: Boolean, default: true },
            // Share of the shop price, by condition: credit, money, and the
            // pre-owned shop price.
            grades: {
                type: [{ _id: false, name: String, credit: Number, money: Number, listing: Number }],
                default: () => [
                    { name: 'Like new', credit: 45, money: 36, listing: 65 },
                    { name: 'Very good', credit: 40, money: 32, listing: 60 },
                    { name: 'Good', credit: 30, money: 24, listing: 45 }
                ]
            },
            flawDeduction: { type: Number, default: 100 }
        },
        recycle: {
            enabled: { type: Boolean, default: true },
            voucher: { type: Number, default: 50 },
            perYear: { type: Number, default: 3 },
            partner: { type: String, default: 'Rifibra, Prato' },
            partnerCity: { type: String, default: 'Prato' },
            bagSize: { type: Number, default: 25 }
        },
        messages: {
            quote: { type: Boolean, default: true },
            offer: { type: Boolean, default: true },
            ready: { type: Boolean, default: true },
            voucher: { type: Boolean, default: true }
        }
    },
    secondLifeSeeded: { type: Boolean, default: false },
    demoSeeded: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model("RentalSettings", rentalSettingsSchema);
