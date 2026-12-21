const mongoose = require("mongoose");

// One physical piece a house rents out (e.g. "VC-GW-014", a gown in IT 40).
// Staff scan its label to move it, hand it over, take it back and send it to
// the cleaner; every such step is kept in `history`.
const rentalUnitSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true },
    // The RFID tag sewn into the piece (EPC), when it has one: staff can read
    // it with an RFID reader instead of scanning the label.
    epc: { type: String, default: undefined, index: true, sparse: true },
    company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    productName: { type: String, default: '' },
    image: { type: String, default: '' },
    size: { type: String, default: '' },
    // Where it is: one of the house's places ("Milano Boutique"), "With the
    // consumer", or a cleaning / repair partner. `spot` is the rail or shelf.
    place: { type: String, default: '' },
    spot: { type: String, default: '' },
    status: {
        type: String,
        enum: ['available', 'reserved', 'on_the_way', 'on_rent', 'inspection', 'cleaning', 'repair', 'retired'],
        default: 'available',
        index: true
    },
    condition: { type: String, default: 'Very good' },
    rentals: { type: Number, default: 0 },
    rental_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Rental', default: null },
    batch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'CleaningBatch', default: null },
    // A delivery of new pieces on its way to a place ("D-318"), until staff scan it in.
    delivery: { type: String, default: '' },
    deliveryFrom: { type: String, default: '' },
    problems: [{ _id: false, text: String, kind: String, by: String, at: { type: Date, default: Date.now } }],
    lastScan: {
        at: { type: Date, default: null },
        by: { type: String, default: '' },
        place: { type: String, default: '' },
        how: { type: String, default: '' }
    },
    retired: {
        at: { type: Date, default: null },
        what: { type: String, default: '' }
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

rentalUnitSchema.index({ company_id: 1, status: 1, place: 1 });

// Every change reaches open screens at once (utils/live, 2026-12-21).
require('../utils/live').attachLive(rentalUnitSchema, 'rental');

module.exports = mongoose.model("RentalUnit", rentalUnitSchema);
