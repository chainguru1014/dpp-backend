// The signed-in person's own profile on the admin site (client 2026-12-23):
// cover image, profile picture, user name and password, for the super admin
// (a Company account) and for staff (Supervisors and working employees,
// Employee accounts). Each person changes only their own record.
const Employee = require('../models/employeeModel');
const Company = require('../models/companyModel');
const { hashPassword, verifyPassword, passwordProblem, DEFAULT_STAFF_PASSWORD } = require('../utils/password');

// A stored picture is a bare filename from /upload (no paths, no links).
const cleanFile = (v: any) => {
    const s = String(v ?? '').trim();
    if (!s) return '';
    return /^[\w.-]{1,200}$/.test(s) ? s : null;
};

const findActor = async (req: any, withPassword = false) => {
    const kind = req.user?.actorKind;
    const id = req.user?.id;
    if (!id) return { kind, actor: null };
    if (kind === 'Employee') {
        const q = Employee.findById(id).populate('company_id', 'name');
        return { kind, actor: await (withPassword ? q.select('+passwordHash') : q) };
    }
    if (kind === 'Company') {
        const q = Company.findById(id);
        return { kind, actor: await (withPassword ? q.select('+passwordHash') : q) };
    }
    return { kind, actor: null };
};

const view = (kind: string, a: any) => ({
    kind,
    name: a.name || '',
    email: a.email || '',
    avatar: a.avatar || '',
    cover: (kind === 'Employee' ? a.cover : a.background) || '',
    role: kind === 'Employee' ? (a.employeeType === 'supervisor' ? 'Supervisor' : 'Working employee') : (a.role === 'super' ? 'Super admin' : 'Company account'),
    companyName: kind === 'Employee' ? (a.company_id?.name || '') : '',
});

// GET /auth/my-profile
exports.getMyProfile = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        next(error);
    }
};

// PUT /auth/my-profile { name?, avatar?, cover? }
exports.updateMyProfile = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        const body = req.body || {};
        if (body.name !== undefined) {
            const name = String(body.name).trim().replace(/\s+/g, ' ');
            if (!name) return res.status(400).json({ status: 'fail', message: 'Please enter your user name.' });
            if (name.length > 60) return res.status(400).json({ status: 'fail', message: 'Please keep your user name under 60 characters.' });
            actor.name = name;
        }
        for (const key of ['avatar', 'cover']) {
            if (body[key] === undefined) continue;
            const file = cleanFile(body[key]);
            if (file === null) return res.status(400).json({ status: 'fail', message: 'This picture could not be used. Please upload it again.' });
            if (key === 'avatar') actor.avatar = file || undefined;
            else if (kind === 'Employee') actor.cover = file || undefined;
            else actor.background = file || undefined;
        }
        await actor.save();
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        next(error);
    }
};

// POST /auth/my-password { current, password }
exports.changeMyPassword = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req, true);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        const current = String(req.body?.current || '');
        const password = String(req.body?.password || '');
        // The current password: the stored one, or, while none is stored yet,
        // the shared starting password.
        const ok = actor.passwordHash
            ? verifyPassword(current, actor.passwordHash)
            : (!DEFAULT_STAFF_PASSWORD || current === DEFAULT_STAFF_PASSWORD);
        if (!ok) return res.status(400).json({ status: 'fail', code: 'badCurrent', message: 'Your current password is not right.' });
        const problem = passwordProblem(password);
        if (problem) return res.status(400).json({ status: 'fail', message: problem });
        if (password === current) return res.status(400).json({ status: 'fail', message: 'Please choose a password that is different from your current one.' });
        actor.passwordHash = hashPassword(password);
        if (kind === 'Employee') actor.passwordIsDefault = false;
        await actor.save();
        return res.status(200).json({ status: 'success', message: 'Your password is changed.' });
    } catch (error) {
        next(error);
    }
};
