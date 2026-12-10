const mongoose = require("mongoose");

const productSchema = new mongoose.Schema({
    company_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company'
    },
    // Legacy whole-product owner pointer. Ownership is now tracked per-unit in the
    // ProductHolding ledger (see utils/ownership.getPrimaryOwner / moveHolding);
    // this field is retained for backward compatibility only.
    current_owner: {
        kind: {
            type: String,
            enum: ['Company', 'User'],
            default: 'Company'
        },
        id: {
            type: mongoose.Schema.Types.ObjectId
        }
    },
    name: {
        type: String,
        require: true
    },
    model: {
        type: String,
    },
    // @deprecated Free-text description — no longer shown in the consumer app
    // (Key Highlights uses detailFacts + the structured fields below instead).
    detail: {
        type: String,
    },
    // Long-form description shown in Lifecycle > Details > "About This Product".
    aboutProduct: { type: String, default: '' },
    // Consumer product-facts (Overview / Lifecycle > Details / Product Summary).
    productType: { type: String, default: '' },
    color: { type: String, default: '' },
    // The colour's swatch (#rrggbb) for the passport's Colors row.
    colorHex: { type: String, default: '' },
    size: { type: String, default: '' },
    // Passport Sizes row: each size with how many are in stock — on the
    // shop floor and in the back store (2026-11-24 client design).
    sizes: {
        type: [{ _id: false, label: { type: String, default: '' }, floor: { type: Number, default: 0 }, back: { type: Number, default: 0 } }],
        default: [],
    },
    // The size system the labels use (e.g. "EU"), shown beside "Sizes".
    sizeSystem: { type: String, default: '' },
    manufactureDate: { type: String, default: '' },
    // Warranty (Product Summary): status label + how many years it stays valid
    // from the date the product was registered.
    warrantyStatus: { type: String, default: '' },
    warrantyValidYears: { type: Number, default: 0 },
    // Structured product-detail facts shown as icon rows on the product card
    // (Material / Fit / Wash / Durability / Traceable product identity) —
    // additive alongside the free-text `detail` field above, not a replacement.
    detailFacts: {
        material: { type: String, default: '' },
        fit: { type: String, default: '' },
        wash: { type: String, default: '' },
        durability: { type: String, default: '' },
        traceableIdentity: { type: String, default: '' }
    },
    // Category key (dashboard groups/filters by this). The list itself is
    // managed by the super admin — see utils/itemCategories.ts; the
    // controllers validate against it.
    itemCategory: {
        type: String,
        default: 'others'
    },
    // Free-text style/SKU code (e.g. "DNM-2501-01"), shown on the dashboard's
    // Traceability Overview table and the products list.
    skuStyleNumber: {
        type: String,
        default: ''
    },
    // GS1 product number (GTIN), stored as 14 digits. With it every item
    // also has a GS1 Digital Link (/01/<GTIN>/21/<item number>);
    // gs1DigitalLink makes new QR codes carry that link instead of ours.
    gtin: {
        type: String,
        default: ''
    },
    // On whenever the product has a GTIN (client 2026-12-10).
    gs1DigitalLink: {
        type: Boolean,
        default: true
    },
    brandInfo: {
        name: {
            type: String,
            required: true,
            trim: true
        },
        // Filled from the company's brand profile (utils/brandProfile), which
        // may still be unfinished: only the name is required.
        detail: {
            type: String,
            default: '',
            trim: true
        },
        websiteUrl: {
            type: String,
            default: '',
            trim: true
        },
        logoUrl: {
            type: String,
            default: '',
            trim: true
        },
        // Optional wide banner shown on the Brand Detail page (app).
        coverUrl: {
            type: String,
            default: ''
        }
    },
    // Retail price shown in the consumer Cart / Purchase pages. Optional —
    // a product without a price shows "price on request" there.
    price: {
        type: Number,
        min: 0
    },
    currency: {
        type: String,
        default: 'EUR',
        trim: true
    },
    // The product alone (no person, no background) on a light card, file in
    // uploads: the app's Categories tiles show it (2026-11-28).
    cutoutImage: {
        type: String,
        default: '',
        trim: true
    },
    // Where the consumer Purchase page's Buy button sends the shopper (the
    // brand's own shop page for this item). Falls back to brandInfo.websiteUrl.
    purchaseUrl: {
        type: String,
        default: '',
        trim: true
    },
    // Certifications shown on the Lifecycle > Materials and Compliance tabs.
    // Mixed so it accepts either the legacy array of names (strings) or
    // objects: { icon, title, content } plus the optional evidence fields
    // { issuer, number, validUntil (YYYY-MM-DD), fileUrl }.
    certifications: [{ type: mongoose.Schema.Types.Mixed }],
    // The app's "Documents and certificates" page: the brand's own papers
    // for this product, each { title, kind, issuer, date (YYYY-MM-DD),
    // fileUrl, note }. kind is one of: care-guide, safety, composition,
    // conformity, test-report, warranty, recycling, other.
    documents: [{ type: mongoose.Schema.Types.Mixed }],
    // Sustainability-impact for the Lifecycle > Dispose tab. Legacy string
    // fields are still read; `items` is the new {icon,value,label,description} list.
    sustainabilityImpact: {
        co2Avoided: { type: String, default: '' },
        waterSaved: { type: String, default: '' },
        energySaved: { type: String, default: '' },
        items: [{ type: mongoose.Schema.Types.Mixed }]
    },
    images: {
        type: Array,
    },
    files: {
        type: Array,
    },
    videos: {
        type: Array,
    },
    serials:{
        type:Array
    },
    warrantyAndGuarantee: {
        images: {
            type: Array
        },
        files: {
            type: Array
        },
        videos: {
            type: Array
        },
        warranty: {
            period: {
                type: Number
            },
            unit: {
                type: Number
            },
            notime: {
                type: Boolean
            },
            lifetime: {
                type: Boolean
            }
        },
        guarantee: {
            period: {
                type: Number
            },
            unit: {
                type: Number
            },
            notime: {
                type: Boolean
            },
            lifetime: {
                type: Boolean
            }
        }
    },
    manualsAndCerts: {
        images: {
            type: Array
        },
        files: {
            type: Array
        },
        videos: {
            type: Array
        },
        public: {
            type: String
        },
        private: {
            type: String
        }
    },
    status: {
        type: String,
        default: ""
    },
    contract_address: {
        type: Array
    },
    total_minted_amount: {
        type: Number,
        default: 0
    },
    printed_amount: {
        type: Number,
        default: 0
    },
    // Mirrors printed_amount above, but for Security QR codes — a separate
    // counter because Security QR codes are their own id space
    // (security_qrcode_id, not qrcode_id — see securityQRCodeModel).
    security_printed_amount: {
        type: Number,
        default: 0
    },
    // Same idea again, one counter per externally-facing identifier type
    // (barcode/nfc/rfid/gs1dl — see productIdentifierModel) since each type
    // is its own printable list on the Generate & Print page.
    identifier_printed_amounts: {
        barcode: { type: Number, default: 0 },
        nfc: { type: Number, default: 0 },
        rfid: { type: Number, default: 0 },
        gs1dl: { type: Number, default: 0 }
    },
    is_deleted: {
        type: Boolean,
        default: false
    },
    parent: {
        type: mongoose.Schema.Types.ObjectId
    },
    parentCount:{
        type:Number,
        default:0
    },
    materialSize: {
        size: { type: String, default: '' },
        materials: [{
            material: { type: String },
            percent: { type: Number },
            // Optional country of origin + uploaded icon (Lifecycle > Materials).
            origin: { type: String, default: '' },
            icon: { type: String, default: '' },
            // "Required for verification": this material must be covered by
            // a certificate (`certificate` = that certification's title).
            required: { type: Boolean, default: false },
            certificate: { type: String, default: '' }
        }]
    },
    maintenance: {
        iconIds: { type: Array, default: [] },
        description: { type: String, default: '' },
        // Optional bullet-point care tips (Lifecycle > Care).
        tips: [{ type: String }]
    },
    disposal: {
        repairUrl: { type: String, default: '' },
        reuseUrl: { type: String, default: '' },
        rentalUrl: { type: String, default: '' },
        disposeUrl: { type: String, default: '' }
    },
    // The four end-of-life services in detail (repair, resell, rent,
    // recycle), each shaped as utils/circularity.SERVICE_FIELDS describes.
    // The `disposal` links above stay as each service's web link, so older
    // products and apps keep working. Always read through
    // utils/circularity.normalizeCircularity.
    // A new product offers all four, taking requests through the app
    // (client 2026-12-08: every product has the four Second life services).
    circularity: {
        type: mongoose.Schema.Types.Mixed,
        default: () => ({ repair: { enabled: true, acceptRequests: true }, resell: { enabled: true, acceptRequests: true }, rent: { enabled: true, acceptRequests: true }, recycle: { enabled: true, acceptRequests: true } }),
    },
    // Videos per product-form step, shown on the matching app Lifecycle tab:
    // { materials, care, dispose, traceability, warranty } — each a list of
    // { url, description }, where url is a YouTube link or an uploaded
    // video file (upload/video).
    tabVideos: { type: mongoose.Schema.Types.Mixed, default: undefined },
    traceabilityEsg: {
        madeIn: { type: String, default: '' },
        // Explicit country of origin (Lifecycle > Traceability); falls back to madeIn.
        originCountry: { type: String, default: '' },
        materialOrigins: [{
            material: { type: String },
            companyName: { type: String },
            country: { type: String, default: '' },
            icon: { type: String, default: '' }
        }],
        shippingLog: { type: String, default: '' },
        distance: { type: String, default: '' },
        co2Production: { type: String, default: '' },
        co2Transportation: { type: String, default: '' },
        // Shipping route detail (Lifecycle > Traceability / Journey > Transportation).
        route: {
            origin: { type: String, default: '' },
            destination: { type: String, default: '' },
            mode: { type: String, default: '' },
            emissions: { type: String, default: '' }
        }
    }
}, { timestamps: true });

// Scan labels (services/scanLabels) are redrawn after changes here.
require('../services/scanLabels').watchSchema(productSchema);

const Product = mongoose.model("Product", productSchema);
module.exports = Product;