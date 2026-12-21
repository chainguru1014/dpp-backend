const mongoose = require("mongoose");

// A shopper's request for one of a product's end-of-life services (repair,
// resell, rent, recycle), sent from the app. The brand answers it in the
// admin panel; every change of status is kept in `history`.
const circularRequestSchema = new mongoose.Schema({
    // Short reference both sides can quote, e.g. "SR-7K2M9Q".
    ref: { type: String, required: true, unique: true },
    kind: { type: String, enum: ['repair', 'resell', 'rent', 'recycle'], required: true },
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    // The physical item, when the request was made from a scanned code.
    qrcode_id: { type: Number, default: null },
    productName: { type: String, default: '' },
    // The consumer's account. Sample (demo) requests of consumers without an
    // account have none.
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    contact: {
        name: { type: String, default: '' },
        email: { type: String, default: '' },
        phone: { type: String, default: '' }
    },
    // What the shopper wrote: the fault, the item's condition, dates wanted…
    message: { type: String, default: '' },
    status: {
        type: String,
        enum: ['new', 'accepted', 'in_progress', 'completed', 'declined', 'cancelled'],
        default: 'new',
        index: true
    },
    // The brand's latest answer to the shopper.
    reply: { type: String, default: '' },
    history: [{
        _id: false,
        status: { type: String },
        stage: { type: String, default: '' },
        note: { type: String, default: '' },
        by: { type: String, default: '' },
        at: { type: Date, default: Date.now }
    }],

    // ── Second life (repair, resell, recycle; design 2026-12-21) ──
    // Requests made from "My pieces" name the consumer's own piece and move
    // through `stage` (see controllers/secondLifeController STAGES); `status`
    // above follows it, so older pages keep working.
    piece_id: { type: mongoose.Schema.Types.ObjectId, ref: 'OwnedPiece', default: null, index: true },
    code: { type: String, default: '' },
    size: { type: String, default: '' },
    image: { type: String, default: '' },
    stage: { type: String, default: '', index: true },
    // What is wrong (repair) or what the consumer says about it (resell).
    problem: {
        kind: { type: String, default: '' },
        text: { type: String, default: '' },
        photos: [{ type: String }]
    },
    // How the piece reaches the house.
    handIn: {
        how: { type: String, default: '' }, // boutique | courier | post
        place: { type: String, default: '' },
        day: { type: Date, default: null }
    },
    // The staff check when the piece was handed in.
    intake: {
        at: { type: Date, default: null },
        by: { type: String, default: '' },
        place: { type: String, default: '' },
        condition: { type: String, default: '' },
        photos: [{ type: String }],
        note: { type: String, default: '' }
    },
    // Repair: the atelier's quote and the consumer's answer.
    quote: {
        items: [{ _id: false, text: String, price: Number }],
        total: { type: Number, default: 0 },
        readyBy: { type: Date, default: null },
        sentAt: { type: Date, default: null },
        answer: { type: String, default: '' }, // accepted | declined
        answeredAt: { type: Date, default: null }
    },
    repair: {
        bag: { type: String, default: '' },
        atelier: { type: String, default: '' },
        sentAt: { type: Date, default: null },
        work: { type: String, default: '' },
        doneAt: { type: Date, default: null },
        doneBy: { type: String, default: '' },
        collectCode: { type: String, default: '' },
        collectedAt: { type: Date, default: null }
    },
    // Resell: the first (estimated) and final offer, and the payment.
    offer: {
        grade: { type: String, default: '' },
        estimate: { type: Number, default: 0 },
        estimateMoney: { type: Number, default: 0 },
        flaws: [{ _id: false, text: String, amount: Number }],
        final: { type: Number, default: 0 },
        finalMoney: { type: Number, default: 0 },
        sentAt: { type: Date, default: null },
        payout: { type: String, default: '' }, // credit | money
        paid: { type: Number, default: 0 },
        paidAt: { type: Date, default: null }
    },
    // Recycle: the bag it went into, its weight and the voucher given.
    recycle: {
        bag_id: { type: mongoose.Schema.Types.ObjectId, ref: 'RecycleBag', default: null },
        bag: { type: String, default: '' },
        weight: { type: Number, default: 0 },
        materials: [{ type: String }],
        voucher: { type: String, default: '' },
        voucherAmount: { type: Number, default: 0 }
    },
    declineReason: { type: String, default: '' },
    demo: { type: Boolean, default: false }
}, { timestamps: true });

circularRequestSchema.index({ company_id: 1, kind: 1, stage: 1 });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(circularRequestSchema, 'secondlife');

module.exports = mongoose.model("CircularRequest", circularRequestSchema);
