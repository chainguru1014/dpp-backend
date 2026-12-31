// The signed-in person's own profile on the admin site (client 2026-12-23):
// cover image, profile picture, user name and password, for the super admin
// (a Company account) and for staff (Supervisors and working employees,
// Employee accounts). Each person changes only their own record.
const Employee = require('../models/employeeModel');
const Company = require('../models/companyModel');
const { PRESETS, isPreset, avatarUrl, removeAvatarFile, savePhoto, contactView, applyContact, buildVcard, readUploadedVcard } = require('../utils/staffProfile');
const { savePrivate, readPrivate, removePrivate, cardLink, isSigned } = require('../utils/privateFiles');
const { appendAuditLog } = require('../utils/employeeAuditLog');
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
    avatar: avatarUrl(a.avatar),
    avatarPreset: String(a.avatar || '').startsWith('preset:') ? String(a.avatar).slice(7) : '',
    ...contactView(a),
    vcard: { mode: a.vcard?.mode || '', phone: !!a.vcard?.phone, linkedin: !!a.vcard?.linkedin, fileName: a.vcard?.fileName || '' },
    cover: (kind === 'Employee' ? a.cover : a.background) || '',
    role: kind === 'Employee' ? (a.employeeType === 'supervisor' ? 'Supervisor' : 'Working employee') : (a.role === 'super' ? 'Super admin' : 'Company account'),
    companyName: kind === 'Employee' ? (a.company_id?.name || '') : '',
    employeeCode: kind === 'Employee' ? (a.employeeCode || '') : '',
    presets: PRESETS,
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

// A message for the person when what they entered cannot be used.
const refuse = (error: any, res: any, next: any) => (error?.statusCode && error.field
    ? res.status(error.statusCode).json({ status: 'fail', field: error.field, message: error.message })
    : next(error));

// PUT /auth/my-profile { name?, avatar?: '' | 'preset:<key>', cover?, linkedin?, whatsapp?, vcard?: { mode, phone, linkedin } }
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
        applyContact(actor, body);
        if (body.vcard && typeof body.vcard === 'object') {
            const mode = String(body.vcard.mode || '');
            if (!['', 'auto', 'upload'].includes(mode)) return res.status(400).json({ status: 'fail', message: 'Please choose how your contact card is made.' });
            if (mode === 'upload' && !actor.vcard?.file) return res.status(400).json({ status: 'fail', field: 'vcard', message: 'Please upload your contact card file (.vcf) first.' });
            actor.vcard = { mode, phone: !!body.vcard.phone, linkedin: !!body.vcard.linkedin, file: actor.vcard?.file, fileName: actor.vcard?.fileName };
        }
        const oldAvatar = actor.avatar;
        for (const key of ['avatar', 'cover']) {
            if (body[key] === undefined) continue;
            const preset = key === 'avatar' && String(body.avatar).startsWith('preset:');
            if (preset && !isPreset(String(body.avatar).slice(7))) return res.status(400).json({ status: 'fail', message: 'Please choose one of the avatars.' });
            const file = preset ? String(body.avatar) : cleanFile(body[key]);
            if (file === null) return res.status(400).json({ status: 'fail', message: 'This picture could not be used. Please upload it again.' });
            if (key === 'avatar') actor.avatar = file || undefined;
            else if (kind === 'Employee') actor.cover = file || undefined;
            else actor.background = file || undefined;
        }
        await actor.save();
        if (oldAvatar !== actor.avatar) await removeAvatarFile(oldAvatar);
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        return refuse(error, res, next);
    }
};

// POST /auth/my-photo { image: data URL } — their own photo, kept private.
exports.setMyPhoto = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        const old = actor.avatar;
        actor.avatar = await savePhoto(req.body?.image);
        await actor.save();
        await removeAvatarFile(old);
        await appendAuditLog(actor._id, 'photo_changed', {}, req.ip);
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        return refuse(error, res, next);
    }
};

// ---- Contact card (vCard), optional (client 2026-12-24) ----
const VCARD_NONE = { status: 'fail', message: 'There is no contact card yet. Please choose how it is made first.' };
const vcardText = async (kind: string, a: any): Promise<string> => {
    if (a.vcard?.mode === 'upload' && a.vcard.file) return (await readPrivate(a.vcard.file)).toString('utf8');
    if (a.vcard?.mode !== 'auto') return '';
    return buildVcard({
        name: a.name,
        email: a.email,
        company: kind === 'Employee' ? a.company_id?.name : (a.role === 'super' ? 'Yometel' : a.name),
        phone: a.vcard.phone ? a.whatsapp : '',
        linkedin: a.vcard.linkedin ? a.linkedin : '',
    });
};
const sendVcard = (res: any, name: string, text: string) => {
    const file = `${String(name || 'contact').normalize('NFKD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-') || 'contact'}.vcf`;
    res.set({ 'Content-Type': 'text/vcard; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' });
    return res.send(text);
};

// POST /auth/my-vcard { file: base64, fileName } — their own .vcf.
exports.uploadMyVcard = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        const text = readUploadedVcard(req.body?.file);
        const old = actor.vcard?.file;
        const fileName = String(req.body?.fileName || 'contact.vcf').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80) || 'contact.vcf';
        actor.vcard = { mode: 'upload', phone: !!actor.vcard?.phone, linkedin: !!actor.vcard?.linkedin, file: await savePrivate(text, 'vcf'), fileName };
        await actor.save();
        await removePrivate(old);
        await appendAuditLog(actor._id, 'vcard_uploaded', {}, req.ip);
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        return refuse(error, res, next);
    }
};

// DELETE /auth/my-vcard — no contact card any more; the file is deleted.
exports.removeMyVcard = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        const old = actor.vcard?.file;
        actor.vcard = { mode: '', phone: false, linkedin: false };
        await actor.save();
        await removePrivate(old);
        await appendAuditLog(actor._id, 'vcard_removed', {}, req.ip);
        return res.status(200).json({ status: 'success', data: view(kind, actor) });
    } catch (error) {
        next(error);
    }
};

// GET /auth/my-vcard — the signed-in person's own card, as a download.
exports.downloadMyVcard = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        const text = actor ? await vcardText(kind, actor) : '';
        if (!text) return res.status(404).json(VCARD_NONE);
        await appendAuditLog(actor._id, 'vcard_downloaded', { by: req.query?.for === 'qr' ? 'qr' : 'owner' }, req.ip);
        return sendVcard(res, actor.name, text);
    } catch (error) {
        next(error);
    }
};

// GET /auth/my-vcard/link — what the QR code holds: a link to the card that
// stops working after five minutes.
exports.myVcardLink = async (req: any, res: any, next: any) => {
    try {
        const { kind, actor } = await findActor(req);
        if (!actor || !actor.vcard?.mode) return res.status(404).json(VCARD_NONE);
        const link = cardLink(kind, String(actor._id));
        await appendAuditLog(actor._id, 'vcard_link_made', { expires: link.expires }, req.ip);
        return res.status(200).json({ status: 'success', data: link });
    } catch (error) {
        next(error);
    }
};

// GET /auth/vcard/:kind/:id?e=&s= — opened from the QR code, no sign-in: only
// with a link made above, while it is valid.
exports.sharedVcard = async (req: any, res: any, next: any) => {
    try {
        const { kind, id } = req.params;
        if (!['Employee', 'Company'].includes(kind) || !/^[a-f0-9]{24}$/.test(id) || !isSigned(`vcard:${kind}:${id}`, req.query.e, req.query.s)) {
            return res.status(403).type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><title>Contact card</title><p style="font:300 18px sans-serif;padding:24px">This link has expired. Please scan the QR code again.</p>');
        }
        const { actor } = await findActor({ user: { actorKind: kind, id } });
        const text = actor ? await vcardText(kind, actor) : '';
        if (!text) return res.status(404).json(VCARD_NONE);
        await appendAuditLog(actor._id, 'vcard_downloaded', { by: 'link' }, req.ip);
        return sendVcard(res, actor.name, text);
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
