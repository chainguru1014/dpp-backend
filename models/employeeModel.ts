const mongoose = require("mongoose");

// Enterprise-employee identity, deliberately separate from userModel/companyModel
// so consumer and employee data never share a collection (per the GDPR dual-route
// requirement). emailHash still backs OTP lookup; the plaintext `email` field
// below is kept only for admin-facing display (Staff Roster/Audit Log).
const employeeSchema = new mongoose.Schema({
    // SHA-256 of the normalized corporate email. Deterministic, so the same
    // address always resolves to the same employee record without us ever
    // storing the address itself.
    emailHash: {
        type: String,
        required: true,
        unique: true
    },
    // Plaintext corporate email, kept for display in the Staff Roster/Audit
    // Log admin UIs. Optional: employees provisioned before this field existed
    // only have emailHash/emailDomain and will show blank until re-invited.
    email: {
        type: String
    },
    // Domain alone (e.g. "hm.com") isn't sensitive on its own and lets us
    // resolve which Company an employee belongs to and report on it.
    emailDomain: {
        type: String,
        required: true,
        index: true
    },
    company_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        required: true
    },
    // Optional internal HR/employee code — distinct from the email hash, set
    // by an admin, never derived from PII.
    employeeCode: {
        type: String
    },
    // Display name, set by an admin at invite time — shown as "Worker" in the
    // mobile app's corporate capture/review screens (captureController
    // snapshots this onto each CaptureRecord as workerLabel).
    name: {
        type: String
    },
    role: {
        type: String,
        enum: ['staff', 'manager', 'admin'],
        default: 'staff'
    },
    // Which surface this employee is provisioned for: a Working Employee
    // signs in on the mobile app; a Supervisor signs in on the frontend
    // dashboard and gets Products + Dashboard access there (see
    // pages/index.js's isEmployeeActor gating). Independent of `role` above,
    // which only ever gated the Staff Console's audit-log tab.
    employeeType: {
        type: String,
        enum: ['working_employee', 'supervisor'],
        default: 'working_employee'
    },
    isActive: {
        type: Boolean,
        default: true
    },
    // Auto-assigned once at creation (a plain incrementing number, "1", "2",
    // "3", ...) via counterModel's per-company sequence — never
    // user-editable, not tied to a physical device. Shown in the mobile
    // app's corporate scan/review UI as "Terminal {terminalId}".
    terminalId: {
        type: String
    },
    // Physical RFID reader assigned to this employee, per reader brand — set
    // by a Supervisor/admin from the Staff Roster (frontend), read by the
    // mobile app's RFID Scan flow (CorporateScannerScreen) to show "your
    // reader" and gate the Connect button. All optional/blank until assigned;
    // the app treats a blank value as "no reader assigned" for that brand.
    rfidReaderIds: {
        yometel: { type: String, default: '' },
        impinj: { type: String, default: '' },
        zebra: { type: String, default: '' }
    },
    // OTP fields, same pattern as userModel/companyModel — select:false so
    // otpCode never comes back on a normal find().
    otpCode: {
        type: String,
        select: false
    },
    // Staff sign-in with work email + password (utils/password, scrypt).
    // Unset for staff who sign in with an email code only.
    passwordHash: {
        type: String,
        select: false
    },
    // True while the password is the shared starting one (DEFAULT_STAFF_PASSWORD),
    // so the Employees page can say "Default password" without the password.
    passwordIsDefault: {
        type: Boolean,
        default: false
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
    lastLoginAt: {
        type: Date
    },
    // Profile picture: the photo taken when the employee registers their
    // face in the app (bare filename in uploads/, like User.avatar).
    avatar: {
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
    // Cover image on their admin-site profile (bare filename, 2026-12-23).
    cover: {
        type: String
    },
    // Set once their face is stored in CompreFace (subject "employee-<id>"),
    // which lets them sign in with Face login.
    faceEnrolledAt: {
        type: Date
    },
    // Set when the employee saves the app's profile page after registering.
    profileCompletedAt: {
        type: Date
    }
}, {
    timestamps: true
});

const Employee = mongoose.model("Employee", employeeSchema);
module.exports = Employee;
