const Employee = require('../models/employeeModel');
const { signJwt } = require('../utils/authShared');
const { normalizeEmail, emailDomain, hashEmail } = require('../utils/pii');
const { generateOtp, sendOtpEmail, OTP_EXPIRY_MINUTES } = require('../utils/otp');
const { appendAuditLog } = require('../utils/employeeAuditLog');
const { hashPassword, passwordProblem, isDefaultPassword } = require('../utils/password');
const { avatarUrl, contactView } = require('../utils/staffProfile');

// See the matching constant/comment in authController.ts — same testing-only
// master OTP code, opt-in via env, shared across both auth paths.
const TEST_OTP_CODE = process.env.TEST_OTP_CODE || '';
// Only for the emails in TEST_OTP_EMAILS (see authController).
const TEST_OTP_EMAILS = String(process.env.TEST_OTP_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

const buildEmployeeResponse = (employee: any) => ({
    _id: employee._id,
    email: employee.email || null,
    emailDomain: employee.emailDomain,
    company_id: employee.company_id?._id || employee.company_id,
    companyName: employee.company_id?.name,
    companyType: employee.company_id?.companyType || null,
    employeeCode: employee.employeeCode,
    name: employee.name || null,
    role: employee.role,
    employeeType: employee.employeeType,
    isActive: employee.isActive,
    terminalId: employee.terminalId,
    rfidReaderIds: {
        yometel: employee.rfidReaderIds?.yometel || '',
        impinj: employee.rfidReaderIds?.impinj || '',
        zebra: employee.rfidReaderIds?.zebra || ''
    },
    lastLoginAt: employee.lastLoginAt,
    avatar: avatarUrl(employee.avatar) || null,
    ...contactView(employee),
    faceEnrolled: !!employee.faceEnrolledAt,
    profileCompletedAt: employee.profileCompletedAt || null
});
// Exported so authController's unified /auth/otp/* endpoints can build the
// same response shape for an Employee owner — see findOtpOwner there.
exports.buildEmployeeResponse = buildEmployeeResponse;

// GET /employee-auth/me — the calling employee's own current record. Used by
// the app to pick up admin-side changes (e.g. rfidReaderIds set from the
// Staff Roster) on reload/focus, without requiring a fresh login — otp/verify
// only ever runs once at sign-in, so without this the app would otherwise
// keep serving the employee data it cached at that moment indefinitely.
exports.me = async (req: any, res: any, next: any) => {
    try {
        const employee = await Employee.findById(req.user.id).populate({ path: 'company_id', select: 'name companyType' });
        if (!employee) {
            return res.status(404).json({ status: 'fail', message: 'Employee not found' });
        }
        return res.status(200).json({
            status: 'success',
            employee: buildEmployeeResponse(employee),
            actorKind: 'Employee'
        });
    } catch (error) {
        next(error);
    }
};

// PATCH /employee-auth/me { name } — the app's staff profile page (shown
// right after registering, and later from Settings). Only the display name
// is the employee's own to change; the photo is set by face registration
// (POST /auth/face/enroll). Saving marks the profile as done.
exports.updateMe = async (req: any, res: any, next: any) => {
    try {
        const employee = await Employee.findById(req.user.id).populate({ path: 'company_id', select: 'name companyType' });
        if (!employee) {
            return res.status(404).json({ status: 'fail', message: 'Employee not found' });
        }
        const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
        if (!name) {
            return res.status(400).json({ status: 'fail', message: 'Name is required' });
        }
        employee.name = name;
        // Optional: employee ID (must be free) and a password for Staff Sign In.
        if (typeof req.body?.employeeCode === 'string' && req.body.employeeCode.trim() && req.body.employeeCode.trim() !== employee.employeeCode) {
            const code = req.body.employeeCode.trim().slice(0, 60);
            const esc = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (await Employee.exists({ _id: { $ne: employee._id }, employeeCode: { $regex: `^${esc}$`, $options: 'i' } })) {
                return res.status(409).json({ status: 'fail', field: 'employeeCode', message: 'This employee ID is already registered.' });
            }
            employee.employeeCode = code;
        }
        if (req.body?.password) {
            const problem = passwordProblem(req.body.password);
            if (problem) return res.status(400).json({ status: 'fail', field: 'password', message: problem });
            employee.passwordHash = hashPassword(req.body.password);
            employee.passwordIsDefault = isDefaultPassword(req.body.password);
        }
        employee.profileCompletedAt = employee.profileCompletedAt || new Date();
        await employee.save();
        return res.status(200).json({
            status: 'success',
            employee: buildEmployeeResponse(employee),
            actorKind: 'Employee'
        });
    } catch (error) {
        next(error);
    }
};

// POST /employee-auth/otp/request — corporate-SSO entry point. Admin-provisioned
// only: this only succeeds for an emailHash a company admin already created via
// employeeController.invite. The raw email exists only for the duration of this
// request (to compute the hash and send the OTP mail); nothing below ever
// writes it to disk — see utils/pii.ts for the one-way hash used everywhere else.
exports.otpRequest = async (req: any, res: any, next: any) => {
    try {
        const email = normalizeEmail(req.body?.email);
        if (!email) {
            return res.status(400).json({ status: 'fail', message: 'email is required' });
        }

        const domain = emailDomain(email);
        const emailHash = hashEmail(email);

        // Admin-provisioned only: a company admin must have already created this
        // employee's record (see employeeController.invite) before they can ever
        // request a code. We deliberately don't distinguish "wrong domain" from
        // "not provisioned" in the response — both are the same generic message,
        // so this endpoint can't be used to enumerate which domains or addresses
        // are recognized.
        const employee = await Employee.findOne({ emailHash }).select('+otpCode +otpExpiresAt +otpAttempts +otpResendAt');
        if (!employee || employee.emailDomain !== domain) {
            return res.status(403).json({ status: 'fail', message: 'This email is not authorized for staff sign-in. Contact your company admin.' });
        }

        if (employee.otpResendAt && employee.otpResendAt.getTime() > Date.now()) {
            return res.status(429).json({ status: 'fail', message: 'Please wait before requesting another code' });
        }

        if (!employee.isActive) {
            return res.status(403).json({ status: 'fail', message: 'This staff account has been deactivated' });
        }

        const code = generateOtp();
        const now = Date.now();
        const otpFields = {
            otpCode: code,
            otpExpiresAt: new Date(now + OTP_EXPIRY_MINUTES * 60 * 1000),
            otpResendAt: new Date(now + 60 * 1000),
            otpAttempts: 0
        };

        Object.assign(employee, otpFields);
        await employee.save();

        // Fire-and-forget — see authController.issueOtp.
        sendOtpEmail(email, code).catch((err: any) => console.error('sendOtpEmail failed:', err));

        if (process.env.NODE_ENV !== 'production') {
            console.log(`[dev-only] Employee OTP code for domain ${domain}: ${code}`);
        }

        return res.status(200).json({ message: 'Code sent' });
    } catch (error) {
        next(error);
    }
};

// POST /employee-auth/otp/verify — same code/attempt/expiry rules as the
// consumer OTP flow, but resolves by emailHash and never touches a User/Company
// email field. On success, appends a 'login' row to the tamper-evident audit log.
exports.otpVerify = async (req: any, res: any, next: any) => {
    try {
        const email = normalizeEmail(req.body?.email);
        const code = String(req.body?.code || '').trim();
        if (!email || !code) {
            return res.status(400).json({ status: 'fail', message: 'email and code are required' });
        }

        const emailHash = hashEmail(email);
        const employee = await Employee.findOne({ emailHash })
            .select('+otpCode +otpExpiresAt +otpAttempts +otpResendAt')
            .populate({ path: 'company_id', select: 'name companyType' });

        if (!employee || !employee.otpCode || !employee.otpExpiresAt) {
            return res.status(400).json({ status: 'fail', message: 'No pending code for this email. Request a new one.' });
        }

        if (!employee.isActive) {
            return res.status(403).json({ status: 'fail', message: 'This staff account has been deactivated' });
        }

        if (employee.otpExpiresAt.getTime() < Date.now()) {
            employee.otpCode = undefined;
            employee.otpExpiresAt = undefined;
            employee.otpAttempts = 0;
            employee.otpResendAt = undefined;
            await employee.save();
            return res.status(400).json({ status: 'fail', message: 'Code expired. Request a new one.' });
        }

        const isTestCode = !!TEST_OTP_CODE && code === TEST_OTP_CODE && (TEST_OTP_EMAILS.includes('*') || TEST_OTP_EMAILS.includes(String(email || '').trim().toLowerCase()));
        if (employee.otpCode !== code && !isTestCode) {
            employee.otpAttempts = (employee.otpAttempts || 0) + 1;
            if (employee.otpAttempts >= 5) {
                employee.otpCode = undefined;
                employee.otpExpiresAt = undefined;
                employee.otpAttempts = 0;
                employee.otpResendAt = undefined;
                await employee.save();
                return res.status(400).json({ status: 'fail', message: 'Too many attempts. Request a new code.' });
            }
            await employee.save();
            return res.status(400).json({ status: 'fail', message: 'Invalid code' });
        }

        employee.otpCode = undefined;
        employee.otpExpiresAt = undefined;
        employee.otpAttempts = 0;
        employee.otpResendAt = undefined;
        employee.lastLoginAt = new Date();
        await employee.save();

        await appendAuditLog(employee._id, 'login', { emailDomain: employee.emailDomain }, req.ip);

        const token = signJwt({ id: employee._id, actorKind: 'Employee', role: employee.role });

        return res.status(200).json({
            status: 'success',
            token,
            employee: buildEmployeeResponse(employee),
            actorKind: 'Employee',
            message: 'Login successful'
        });
    } catch (error) {
        next(error);
    }
};
