const mongoose = require("mongoose");

// A brand a company sells under. A company can have several; each has its
// own details (what a new product of that brand starts with) and its own
// product page design. Products carry a copy of the details in
// product.brandInfo and are matched to their brand by name.
const brandSchema = new mongoose.Schema({
    company_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        required: true
    },
    name: { type: String, required: true, trim: true },
    // Lowercased name: one brand per name within a company, whatever the capitals.
    nameKey: { type: String, required: true },
    detail: { type: String, default: '' },
    // A short line under the name (e.g. "Maison Européenne"), shown on the
    // staff capture page's brand card.
    tagline: { type: String, default: '' },
    websiteUrl: { type: String, default: '' },
    logoUrl: { type: String, default: '' },
    coverUrl: { type: String, default: '' },
    // The brand's product page design — always read through
    // utils/dppTheme.normalizeDppTheme. Unset means the Yometel defaults.
    dppTheme: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // Kept in the database but not listed anywhere (admin Brands, shoppers'
    // Following): e.g. the non-apparel demo brands since 2026-12-08.
    hidden: { type: Boolean, default: false }
}, { timestamps: true });

brandSchema.index({ company_id: 1, nameKey: 1 }, { unique: true });

// Scan labels (services/scanLabels) are redrawn after changes here.
require('../services/scanLabels').watchSchema(brandSchema);

module.exports = mongoose.model("Brand", brandSchema);
