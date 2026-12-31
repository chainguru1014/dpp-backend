const Employee = require('../models/employeeModel');
const Company = require('../models/companyModel');
const AppError = require('../utils/appError');
const { emailDomain, hashEmail } = require('../utils/pii');
const { appendAuditLog } = require('../utils/employeeAuditLog');
const { getNextSequence } = require('../models/counterModel');
const { formatTerminalId } = require('../utils/idFormat');
const { sendWelcomeEmail } = require('../utils/welcomeEmail');
const { avatarUrl, contactView, applyContact, savePhoto, removeAvatarFile } = require('../utils/staffProfile');
const { removePrivate } = require('../utils/privateFiles');
const { hashPassword, adminPasswordProblem, isDefaultPassword, DEFAULT_STAFF_PASSWORD } = require('../utils/password');

const buildEmployeeResponse = (employee: any) => ({
    _id: employee._id,
    email: employee.email || null,
    emailDomain: employee.emailDomain,
    company_id: employee.company_id?._id || employee.company_id,
    companyName: employee.company_id?.name,
    employeeCode: employee.employeeCode,
    name: employee.name || null,
    avatar: avatarUrl(employee.avatar),
    ...contactView(employee),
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
    createdAt: employee.createdAt,
    // Never the password itself: whether there is one, and whether it is
    // still the shared starting one (Employees page, 2026-12-16).
    hasPassword: !!employee.passwordHash,
    passwordIsDefault: !!employee.passwordHash && !!employee.passwordIsDefault
});

// Picks only the 3 known reader-brand keys out of a request body's
// rfidReaderIds object, coercing each to a trimmed string — never trusts the
// client to send exactly this shape.
const sanitizeRfidReaderIds = (input: any): { yometel: string; impinj: string; zebra: string } | null => {
    if (!input || typeof input !== 'object') return null;
    return {
        yometel: String(input.yometel || '').trim(),
        impinj: String(input.impinj || '').trim(),
        zebra: String(input.zebra || '').trim()
    };
};

/** Resolves the Company doc a roster request (invite/list/update/remove) acts
 * against, and whether the requester may WRITE to it. Mirrors
 * companyController.resolveProcessStepsActor's actorKind branching: a Company
 * actor manages its own roster directly; an Employee actor may only manage
 * their own company's roster, and only if they're a Supervisor. */
const resolveRosterActor = async (req: any) => {
    if (req.user.actorKind === 'Company') {
        const company = await Company.findById(req.user.id).select('role allowedEmailDomains');
        if (!company) {
            return { company: null, canWrite: false };
        }
        return { company, canWrite: true };
    }
    const employee = await Employee.findById(req.user.id).select('company_id employeeType');
    if (!employee) {
        return { company: null, canWrite: false };
    }
    const company = await Company.findById(employee.company_id).select('role allowedEmailDomains');
    if (!company) {
        return { company: null, canWrite: false };
    }
    return { company, canWrite: employee.employeeType === 'supervisor' };
};

const resolveInviteCompany = async (requester: any, domain: string, companyId?: string) => {
    if (requester.role !== 'super') {
        return requester;
    }
    // The super admin picks the company in the Add staff dialog; the email's
    // domain is then checked against that company's domains by the caller.
    if (companyId) {
        const chosen = await Company.findOne({ _id: companyId, role: { $ne: 'super' } });
        if (!chosen) {
            const err: any = new Error('The selected company was not found.');
            err.statusCode = 404;
            throw err;
        }
        return chosen;
    }
    const target = await Company.findOne({ role: { $ne: 'super' }, allowedEmailDomains: domain });
    if (!target) {
        const err: any = new Error(`No registered company uses the domain ${domain}.`);
        err.statusCode = 400;
        throw err;
    }
    return target;
};

// POST /employee-auth/employees — admin-provisions a staff account. This is the
// ONLY way an Employee record gets created: employeeAuthController.otpRequest
// refuses to send a code for anyone not already provisioned here.
exports.invite = async (req: any, res: any, next: any) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const role = req.body?.role || 'staff';
        const employeeType = req.body?.employeeType || 'working_employee';
        if (!email || !email.includes('@')) {
            return res.status(400).json({ status: 'fail', message: 'A valid email is required' });
        }
        if (!['staff', 'manager', 'admin'].includes(role)) {
            return res.status(400).json({ status: 'fail', message: 'role must be staff, manager, or admin' });
        }
        if (!['working_employee', 'supervisor'].includes(employeeType)) {
            return res.status(400).json({ status: 'fail', message: 'employeeType must be working_employee or supervisor' });
        }

        // Must include allowedEmailDomains — resolveInviteCompany returns this
        // same doc as `company` for a non-super requester, and the domain
        // check right below reads company.allowedEmailDomains off it.
        const { company: requester, canWrite } = await resolveRosterActor(req);
        if (!requester) {
            return res.status(404).json({ status: 'fail', message: 'Company not found' });
        }
        if (!canWrite) {
            return res.status(403).json({ status: 'fail', message: 'Only a Supervisor or company admin may manage staff' });
        }
        // A Supervisor (actorKind 'Employee' reaching this point is always one —
        // canWrite above already excludes a working_employee) may only manage
        // working employees, never provision or edit another Supervisor.
        if (req.user.actorKind === 'Employee' && employeeType === 'supervisor') {
            return res.status(403).json({ status: 'fail', message: 'A Supervisor may only manage working employees, not other Supervisors' });
        }

        const domain = emailDomain(email);
        let company: any;
        try {
            company = await resolveInviteCompany(requester, domain, req.body?.company_id);
        } catch (err: any) {
            return res.status(err.statusCode || 400).json({ status: 'fail', message: err.message });
        }

        if (!company.allowedEmailDomains || !company.allowedEmailDomains.includes(domain)) {
            return res.status(400).json({
                status: 'fail',
                message: `${domain} is not this company's domain. Use an email ending in @${(company.allowedEmailDomains || [])[0] || 'the company domain'}, or add ${domain} to the company's domains first.`
            });
        }

        const emailHash = hashEmail(email);
        let employee = await Employee.findOne({ emailHash });

        if (employee && String(employee.company_id) !== String(company._id)) {
            return res.status(409).json({ status: 'fail', message: 'This email is already provisioned under a different company' });
        }
        if (employee && req.user.actorKind === 'Employee' && employee.employeeType === 'supervisor') {
            return res.status(403).json({ status: 'fail', message: 'A Supervisor may only manage working employees, not other Supervisors' });
        }

        const rfidReaderIds = sanitizeRfidReaderIds(req.body?.rfidReaderIds);

        if (await codeTaken(req.body?.employeeCode, employee?._id)) return res.status(409).json(CODE_TAKEN);
        // Optional photo and contact links (client 2026-12-24); checked before
        // anything is saved.
        const contact: any = {};
        applyContact(contact, req.body);
        const photo = req.body?.photo ? await savePhoto(req.body.photo) : '';

        let isNew = false;
        if (employee) {
            employee.email = email;
            employee.role = role;
            employee.employeeType = employeeType;
            employee.employeeCode = req.body?.employeeCode || employee.employeeCode;
            employee.name = req.body?.name || employee.name;
            employee.isActive = true;
            if (contact.linkedin) employee.linkedin = contact.linkedin;
            if (contact.whatsapp) employee.whatsapp = contact.whatsapp;
            if (photo) { await removeAvatarFile(employee.avatar); employee.avatar = photo; }
            if (rfidReaderIds) {
                employee.rfidReaderIds = { ...(employee.rfidReaderIds || {}), ...rfidReaderIds };
            }
            await employee.save();
        } else {
            isNew = true;
            const terminalSeq = await getNextSequence(`terminal:${company._id}`);
            employee = await Employee.create({
                email,
                emailHash,
                emailDomain: domain,
                company_id: company._id,
                employeeCode: req.body?.employeeCode,
                name: req.body?.name,
                ...contact,
                avatar: photo || undefined,
                role,
                employeeType,
                isActive: true,
                terminalId: formatTerminalId(terminalSeq),
                rfidReaderIds: rfidReaderIds || undefined,
                // Staff sign in on the app with email + password: working
                // employees and Supervisors start with the shared staff
                // password (2026-12-15; Supervisors too since 2026-12-16).
                passwordHash: DEFAULT_STAFF_PASSWORD ? hashPassword(DEFAULT_STAFF_PASSWORD) : undefined,
                passwordIsDefault: !!DEFAULT_STAFF_PASSWORD
            });
        }

        await appendAuditLog(employee._id, isNew ? 'provisioned' : 'updated', { role, employeeType, by: String(req.user.id) }, req.ip);

        // A newly added person is told they have an account and how to sign
        // in. Not awaited: SMTP can take minutes, and a failed email must not
        // undo the account.
        if (isNew) {
            sendWelcomeEmail({ to: email, name: employee.name, companyName: company.name, employeeType, password: DEFAULT_STAFF_PASSWORD || undefined })
                .catch((err: any) => console.error('Welcome email failed:', err));
        }

        return res.status(200).json({ status: 'success', data: buildEmployeeResponse(employee) });
    } catch (error: any) {
        if (error.statusCode && error.field) return res.status(error.statusCode).json({ status: 'fail', field: error.field, message: error.message });
        if (error.statusCode) {
            return next(new AppError(error.statusCode, 'fail', error.message));
        }
        next(error);
    }
};

// An employee ID belongs to one person (the app's own registration checks the same).
const codeTaken = async (code: any, exceptId?: any) => {
    const clean = String(code || '').trim();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !!(await Employee.exists({ ...(exceptId ? { _id: { $ne: exceptId } } : {}), employeeCode: { $regex: `^${escaped}$`, $options: 'i' } }));
};
const CODE_TAKEN = { status: 'fail', field: 'employeeCode', message: 'This employee ID is already used by someone else.' };

// GET /employee-auth/employees — roster for the caller's own company. The
// platform "super" account has no roster of its own, so it always sees every
// company's employees instead (each row's company name comes along via populate).
exports.list = async (req: any, res: any, next: any) => {
    try {
        const { company: requester, canWrite } = await resolveRosterActor(req);
        if (!requester) {
            return next(new AppError(404, 'fail', 'Company not found'));
        }
        if (!canWrite) {
            return next(new AppError(403, 'fail', 'Only a Supervisor or company admin may view staff'));
        }
        const filter: any = requester.role === 'super' ? {} : { company_id: requester._id };
        // Super admin: one company's staff (Employees page, chosen company).
        if (requester.role === 'super' && req.query?.companyId && /^[a-f0-9]{24}$/i.test(String(req.query.companyId))) {
            filter.company_id = String(req.query.companyId);
        }
        // A Supervisor only manages working employees, so other Supervisors
        // (including themselves) never appear in their own roster view.
        if (req.user.actorKind === 'Employee') {
            filter.employeeType = 'working_employee';
        }
        const employees = await Employee.find(filter)
            .select('+passwordHash')
            .sort({ createdAt: -1 })
            .populate({ path: 'company_id', select: 'name' });
        return res.status(200).json({ status: 'success', data: employees.map(buildEmployeeResponse) });
    } catch (error) {
        next(error);
    }
};

// PATCH /employee-auth/employees/:id — update role/employeeCode/isActive.
// Ownership-checked: a Company (unless "super") may only edit its own employees.
exports.update = async (req: any, res: any, next: any) => {
    try {
        const employee = await Employee.findById(req.params.id).select('+passwordHash');
        if (!employee) {
            return next(new AppError(404, 'fail', 'Employee not found'));
        }

        const { company: requester, canWrite } = await resolveRosterActor(req);
        if (!requester) {
            return next(new AppError(404, 'fail', 'Company not found'));
        }
        if (!canWrite) {
            return next(new AppError(403, 'fail', 'Only a Supervisor or company admin may manage staff'));
        }
        if (requester.role !== 'super' && String(employee.company_id) !== String(requester._id)) {
            return next(new AppError(403, 'fail', 'You do not have permission to manage this employee'));
        }
        if (req.user.actorKind === 'Employee' && employee.employeeType === 'supervisor') {
            return next(new AppError(403, 'fail', 'A Supervisor may only manage working employees, not other Supervisors'));
        }

        const { role, employeeType, isActive, employeeCode, name, email } = req.body || {};
        if (req.user.actorKind === 'Employee' && employeeType === 'supervisor') {
            return res.status(403).json({ status: 'fail', message: 'A Supervisor may not promote an employee to Supervisor' });
        }
        if (role !== undefined) {
            if (!['staff', 'manager', 'admin'].includes(role)) {
                return res.status(400).json({ status: 'fail', message: 'role must be staff, manager, or admin' });
            }
            employee.role = role;
        }
        if (employeeType !== undefined) {
            if (!['working_employee', 'supervisor'].includes(employeeType)) {
                return res.status(400).json({ status: 'fail', message: 'employeeType must be working_employee or supervisor' });
            }
            employee.employeeType = employeeType;
        }
        if (email !== undefined) {
            const normalized = String(email).trim().toLowerCase();
            if (!normalized || !normalized.includes('@')) {
                return res.status(400).json({ status: 'fail', message: 'A valid email is required' });
            }
            const newHash = hashEmail(normalized);
            if (newHash !== employee.emailHash) {
                const clash = await Employee.findOne({ emailHash: newHash, _id: { $ne: employee._id } });
                if (clash) {
                    return res.status(409).json({ status: 'fail', message: 'This email is already provisioned for another employee' });
                }
            }
            employee.email = normalized;
            employee.emailHash = newHash;
            employee.emailDomain = emailDomain(normalized);
        }
        // A new password, set by the super admin or the Supervisor
        // (Employees page, 2026-12-16).
        if (req.body?.password !== undefined) {
            const problem = adminPasswordProblem(req.body.password);
            if (problem) return res.status(400).json({ status: 'fail', field: 'password', message: problem });
            employee.passwordHash = hashPassword(String(req.body.password));
            employee.passwordIsDefault = isDefaultPassword(req.body.password);
        }
        if (isActive !== undefined) employee.isActive = !!isActive;
        if (employeeCode !== undefined) {
            if (await codeTaken(employeeCode, employee._id)) return res.status(409).json(CODE_TAKEN);
            employee.employeeCode = String(employeeCode).trim().slice(0, 60);
        }
        applyContact(employee, req.body);
        const oldPhoto = req.body?.photo !== undefined ? employee.avatar : '';
        if (req.body?.photo !== undefined) employee.avatar = req.body.photo ? await savePhoto(req.body.photo) : undefined;
        if (name !== undefined) employee.name = name;
        if (req.body?.rfidReaderIds !== undefined) {
            const rfidReaderIds = sanitizeRfidReaderIds(req.body.rfidReaderIds);
            if (rfidReaderIds) {
                employee.rfidReaderIds = { ...(employee.rfidReaderIds || {}), ...rfidReaderIds };
            }
        }
        await employee.save();
        await removeAvatarFile(oldPhoto);

        await appendAuditLog(employee._id, 'updated', { role: employee.role, employeeType: employee.employeeType, isActive: employee.isActive, ...(req.body?.password !== undefined ? { passwordChanged: true } : {}), by: String(req.user.id) }, req.ip);

        return res.status(200).json({ status: 'success', data: buildEmployeeResponse(employee) });
    } catch (error: any) {
        if (error?.statusCode && error.field) return res.status(error.statusCode).json({ status: 'fail', field: error.field, message: error.message });
        next(error);
    }
};

// DELETE /employee-auth/employees/:id — removes an employee's roster entry.
// Ownership-checked the same way update() is.
exports.remove = async (req: any, res: any, next: any) => {
    try {
        const employee = await Employee.findById(req.params.id);
        if (!employee) {
            return next(new AppError(404, 'fail', 'Employee not found'));
        }

        const { company: requester, canWrite } = await resolveRosterActor(req);
        if (!requester) {
            return next(new AppError(404, 'fail', 'Company not found'));
        }
        if (!canWrite) {
            return next(new AppError(403, 'fail', 'Only a Supervisor or company admin may manage staff'));
        }
        if (requester.role !== 'super' && String(employee.company_id) !== String(requester._id)) {
            return next(new AppError(403, 'fail', 'You do not have permission to manage this employee'));
        }
        if (req.user.actorKind === 'Employee' && String(employee._id) === String(req.user.id)) {
            return next(new AppError(400, 'fail', 'You cannot remove your own account'));
        }
        if (req.user.actorKind === 'Employee' && employee.employeeType === 'supervisor') {
            return next(new AppError(403, 'fail', 'A Supervisor may only manage working employees, not other Supervisors'));
        }

        await Employee.deleteOne({ _id: employee._id });
        await Promise.all([removeAvatarFile(employee.avatar), removePrivate(employee.vcard?.file)]);
        await appendAuditLog(employee._id, 'removed', { by: String(req.user.id) }, req.ip);

        return res.status(200).json({ status: 'success' });
    } catch (error) {
        next(error);
    }
};
