const mongoose = require("mongoose");

// One physical piece a consumer owns (e.g. "VC-DJ-018", a dinner jacket in
// IT 50), shown in the app's My pieces. It keeps its passport history through
// repairs, a sale back to the house (it is then the house's pre-owned piece,
// listed in the boutique), and recycling.
const ownedPieceSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    productName: { type: String, default: '' },
    image: { type: String, default: '' },
    size: { type: String, default: '' },
    // Who has it now: a consumer (with or without an account) or the house.
    owner: {
        kind: { type: String, enum: ['User', 'Consumer', 'Company'], default: 'User' },
        id: { type: mongoose.Schema.Types.ObjectId, default: null },
        name: { type: String, default: '' },
        city: { type: String, default: '' }
    },
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    // Consumers who had it before (sold back): it stays in their My pieces as
    // a past piece.
    formerUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }],
    // owned: with its owner · in_service: handed in for repair/resale/recycling
    // house: bought back, not listed yet · listed: in the pre-owned shop
    // sold: sold again as pre-owned · recycled
    status: {
        type: String,
        enum: ['owned', 'in_service', 'house', 'listed', 'sold', 'recycled'],
        default: 'owned',
        index: true
    },
    boughtAt: { type: Date, default: null },
    boughtFrom: { type: String, default: '' },
    price: { type: Number, default: 0 },
    ownersBefore: { type: Number, default: 0 },
    grade: { type: String, default: '' },
    flaws: [{ type: String }],
    listing: {
        price: { type: Number, default: 0 },
        place: { type: String, default: '' },
        at: { type: Date, default: null },
        by: { type: String, default: '' },
        soldAt: { type: Date, default: null }
    },
    history: [{
        _id: false,
        text: { type: String, default: '' },
        place: { type: String, default: '' },
        by: { type: String, default: '' },
        ref: { type: String, default: '' },
        at: { type: Date, default: Date.now }
    }],
    demo: { type: Boolean, default: false }
}, { timestamps: true });

ownedPieceSchema.index({ company_id: 1, status: 1 });

module.exports = mongoose.model("OwnedPiece", ownedPieceSchema);
