const mongoose = require("mongoose");
const { COMPANY_TYPE_KEYS, DEFAULT_COMPANY_TYPE } = require('../utils/companyTypes');

const companySchema = new mongoose.Schema({
    name: {
        type: String,
        require: true
    },
    // Access role. 'super' = platform super admin (the built-in "admin" account);
    // 'company' = a normal brand company. Defaults to 'company' for new accounts.
    role: {
        type: String,
        enum: ['super', 'company'],
        default: 'company'
    },
    // Legacy/inert-for-passwordless-accounts: previously required for all
    // companies, but Google/Apple/OTP-linked companies never set one. No
    // longer required — never read/compared for those accounts.
    password: {
        type: String,
        required: false
    },
    // The super admin's own password, set on their profile page (utils/password,
    // scrypt; 2026-12-23). Unset: the shared starting password still works.
    passwordHash: {
        type: String,
        select: false
    },
    email: {
        type: String,
        unique: true,
        sparse: true
    },
    // Corporate email domains (e.g. "hm.com") whose staff may sign in via the
    // employee route (/employee-auth). Lowercased, no leading "@". Empty
    // means this company has no employee-route access configured yet.
    // Kind of business (utils/companyTypes.ts), chosen when the company is
    // registered. Older companies are Bookstore RFID (set once at
    // server start, see server.ts).
    companyType: {
        type: String,
        enum: COMPANY_TYPE_KEYS,
        default: DEFAULT_COMPANY_TYPE
    },
    allowedEmailDomains: {
        type: [String],
        default: []
    },
    // The company's GS1 company prefix (digits, 6-12 long). New products get
    // their GTIN from it, and RFID tags their SGTIN-96 EPC (client 2026-12-10:
    // every code follows GS1 for the EU passport).
    gs1CompanyPrefix: {
        type: String,
        default: ''
    },
    title: {
        type: String
    },
    logo: {
        type: String
    },
    // Optional contact links and contact card on their profile (client
    // 2026-12-24; utils/staffProfile). Blank until the person fills them in.
    linkedin: {
        type: String
    },
    // With the country code, "+31612345678".
    whatsapp: {
        type: String
    },
    // mode: '' none | 'auto' made from the profile | 'upload' their own .vcf
    // (a private file). phone / linkedin: whether the made one includes them.
    vcard: {
        mode: { type: String, enum: ['', 'auto', 'upload'], default: '' },
        phone: { type: Boolean, default: false },
        linkedin: { type: Boolean, default: false },
        file: { type: String },
        fileName: { type: String }
    },
    avatar: {
        type: String
    },
    background: {
        type: String
    },
    detail: {
        type: String
    },
    location: {
        type: String
    },
    // Company signup is admin-only (POST /company); this exists so a Company
    // actor logging in via passwordless (Google/Apple/OTP) is never wrongly
    // treated as needing profile completion. Defaults true since an
    // admin-created company is filled out directly, with nothing left to
    // complete — see the strict `=== false` check in authController.ts and
    // pages/index.js (a falsy check would misfire on records that predate
    // this field, which have it unset rather than true).
    profileCompleted: {
        type: Boolean,
        default: true
    },
    wallet: {
        type: String
    },
    privateKey: {
        type: String
    },
    idDocuments: {
        type: Array
    },
    businessDocuments: {
        type: Array
    },
    isVerified: {
        type: Boolean,
        default: false
    },
    // Passwordless auth linking — mirrors the fields added to userModel so a
    // Company (brand/admin) account can also sign in via Google/Apple/OTP.
    // Companies are never auto-created by these flows; only linked when an
    // email already matches an existing Company document.
    googleId: {
        type: String,
        sparse: true
    },
    appleId: {
        type: String,
        sparse: true
    },
    otpCode: {
        type: String,
        select: false
    },
    otpExpiresAt: {
        type: Date
    },
    otpAttempts: {
        type: Number,
        default: 0
    },
    otpResendAt: {
        type: Date
    },
    emailVerified: {
        type: Boolean,
        default: false
    },
    // Configurable "Worker Operations" step labels shown as a numbered grid on
    // the mobile app's employee home screen. Array position is the display
    // order (1-10) — no separate order field. Non-blank validation happens in
    // companyController, not here, so this never blocks Company.create().
    processSteps: {
        type: [{
            entity: { type: String, trim: true, default: '' },
            type: { type: String, trim: true, default: '' }
        }],
        default: [{ entity: '', type: 'general' }]
    },
    // The brand shown on this company's products: entered once here and
    // used to fill in every new product (a product can still differ).
    brand: {
        name: { type: String, default: '' },
        detail: { type: String, default: '' },
        websiteUrl: { type: String, default: '' },
        logoUrl: { type: String, default: '' },
        coverUrl: { type: String, default: '' }
    },
    // Look of this brand's shopper-facing product page (colours, font,
    // button shape, which sections show and in what order). Unset means the
    // Yometel defaults — always read through utils/dppTheme.normalizeDppTheme.
    dppTheme: {
        type: mongoose.Schema.Types.Mixed,
        default: undefined
    }
});

const Company = mongoose.model("Company", companySchema);
module.exports = Company;