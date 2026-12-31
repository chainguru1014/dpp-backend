const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
    wallet: {
        type: String,
        unique: true,
        sparse: true  // Allows multiple null values, but enforces uniqueness for non-null values
    },
    // Legacy/inert: passwordless auth (Google/Apple/email OTP) replaced
    // password-based login. Field kept schema-only for backward compatibility
    // with old records — never read or compared anywhere anymore.
    password: {
        type: String,
        required: false
    },
    role: {
        type: String,
        enum: ['User', 'Company', 'Admin'],
        default: 'User'
    },
    // No longer required at the schema level: consumer ("client") accounts
    // identify with `nickname` only and must never be asked for a real name.
    // Still used to display agent/company-linked accounts that do provide one.
    name: {
        type: String,
        required: false
    },
    // Consumer-facing display name — the only "name" a client-type user ever
    // provides. Part of the GDPR-safe avatar dataset (nickname/gender/birthYear/country).
    nickname: {
        type: String
    },
    email: {
        type: String,
        unique: true,
        sparse: true,
        required: false
    },
    avatar: {
        type: String,
    },
    isApproved: {
        type: Boolean,
        default: false
    },
    company_name: {
        type: String
    },
    company_logo: {
        type: String
    },
    company_detail: {
        type: String
    },
    // New fields for user type and profile
    userType: {
        type: String,
        enum: ['client', 'agent'],
        default: 'client'
    },
    gender: {
        type: String,
        enum: ['male', 'female', 'other']
    },
    // Body size and style, all optional, entered on "Size and style" after
    // registering (client 2026-12-24). The AI pages use them, so nobody has
    // to enter them again. The lists are the keys of the app's choices.
    style: {
        category: { type: [String], default: undefined },
        colour: { type: [String], default: undefined },
        material: { type: [String], default: undefined },
        style: { type: [String], default: undefined },
        budget: { type: [String], default: undefined },
        note: { type: String },
        maxPrice: { type: Number },
        bodyType: { type: String },
        height: { type: String },
        sizeTop: { type: String },
        sizeBottom: { type: String },
        shoe: { type: String },
        updatedAt: { type: Date }
    },
    // Legacy: exact age, previously collected directly. Kept for old records
    // and for the 'agent' branch; client-type accounts should use birthYear
    // instead and have their age derived dynamically (see authShared.buildUserResponse).
    age: {
        type: Number
    },
    // 4-digit year only (never a full date of birth) — deliberately coarser
    // than a DOB so it carries less re-identification risk while still
    // letting marketing compute an accurate age indefinitely: currentYear - birthYear.
    birthYear: {
        type: Number
    },
    country: {
        type: String
    },
    firstName: {
        type: String
    },
    lastName: {
        type: String
    },
    dateOfBirth: {
        type: String
    },
    address: {
        type: String
    },
    addressStreet: {
        type: String
    },
    addressCity: {
        type: String
    },
    addressState: {
        type: String
    },
    addressZipCode: {
        type: String
    },
    addressCountry: {
        type: String
    },
    phoneNumber: {
        type: String
    },
    googleId: {
        type: String,
        sparse: true
    },
    isGoogleUser: {
        type: Boolean,
        default: false
    },
    appleId: {
        type: String,
        sparse: true
    },
    // OTP fields for passwordless email sign-in. otpCode is select:false so it
    // never comes back on normal reads/find() — controllers must explicitly
    // .select('+otpCode') to read it.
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
    // Set once this user's face is enrolled for face sign-in. The face
    // embedding itself lives in CompreFace (subject = this user's _id), not here.
    faceEnrolledAt: {
        type: Date
    },
    // Which method created the account (face / google / apple / email).
    signupMethod: {
        type: String,
        enum: ['face', 'google', 'apple', 'email']
    },
    profileCompleted: {
        type: Boolean,
        default: false
    },
    // Push-notification consent + the resulting token — per the GDPR brief,
    // this is meant to be the *only* key used to reach a consumer, so it's
    // stored independent of any PII field.
    pushConsent: {
        type: Boolean,
        default: false
    },
    deviceToken: {
        type: String
    },
    // AI Concierge personalization consent (learning from scans/favorites/
    // browsing history, shared with participating brands for recommendations).
    // Shown once after first login and reachable any time after via
    // "Privacy Preferences" — see authController.aiConciergeConsent.
    // `aiConciergeConsentAt` is unset (not just falsy) until the user has
    // actually made a decision either way, which is what the client checks
    // to decide whether to show the consent screen again; `aiConciergeConsent`
    // alone can't carry that distinction since "declined" and "never asked"
    // would otherwise both be `false`.
    aiConciergeConsent: {
        type: Boolean,
        default: false
    },
    aiConciergeConsentAt: {
        type: Date
    }
});

const User = mongoose.model("User", userSchema);
module.exports = User;