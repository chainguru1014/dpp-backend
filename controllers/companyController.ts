const Company = require('../models/companyModel');
const Product = require('../models/productModel')
const Employee = require('../models/employeeModel');
const Brand = require('../models/brandModel');
const base = require('./baseController');
const APIFeatures = require('../utils/apiFeatures');
const AppError = require('../utils/appError');
const { encrypt } = require('../utils/helper');
const { emailDomain, hashEmail } = require('../utils/pii');
const { getNextSequence } = require('../models/counterModel');
const { formatTerminalId } = require('../utils/idFormat');
const qrcode = require('qrcode');
const QRcode = require('../models/qrcodeModel');
const mongoose = require("mongoose");
const { normalizeDppTheme } = require("../utils/dppTheme");
const { sendWelcomeEmail } = require('../utils/welcomeEmail');
const { hashPassword, DEFAULT_STAFF_PASSWORD } = require('../utils/password');

// Fixed set of process-step "type" categories — the mobile app translates
// each key via i18n instead of displaying admin-entered free text, so the
// value stored here must be one of these keys, not an arbitrary string. Keep
// in sync with frontend/src/features/process-steps/ProcessStepsPage.js's
// TYPE_OPTIONS and app/src/screens/EmployeeHomeScreen.tsx's TYPE_LABEL_KEYS.
const PROCESS_STEP_TYPE_KEYS = [
    'receiving', 'shipping', 'finalInspection', 'inboundScan', 'packing',
    'unpacking', 'storeReceipt', 'inspection', 'returnCheck', 'disposal', 'general'
];

exports.getAllCompanys = base.getAll(Company);
exports.getCompany = base.getOne(Company);

// Makes the company's contact/admin email a Supervisor employee of that
// company, so it can sign in to the dashboard right away. Idempotent: an
// existing employee of this same company is left untouched. Returns a
// warning message (never throws for business cases) when the email already
// belongs to another live company's staff; '' otherwise.
const ensureDefaultSupervisor = async (company: any, rawEmailInput: any) => {
    const rawEmail = String(rawEmailInput || '').trim().toLowerCase();
    if (!rawEmail || !rawEmail.includes('@') || company.role === 'super') return '';
    const domain = emailDomain(rawEmail);
    const emailHash = hashEmail(rawEmail);

    if (!(company.allowedEmailDomains || []).includes(domain)) {
        await Company.updateOne({ _id: company._id }, { $addToSet: { allowedEmailDomains: domain } });
    }

    const existing = await Employee.findOne({ emailHash });
    if (existing && String(existing.company_id) === String(company._id)) return '';
    if (existing) {
        const owner = await Company.findById(existing.company_id).select('name');
        if (owner) {
            return `${rawEmail} is already a staff account of "${owner.name}", so it was not added as this company's Supervisor.`;
        }
    }

    // New employee — or an orphaned one whose company was deleted, which is
    // moved over to this company.
    const terminalSeq = await getNextSequence(`terminal:${company._id}`);
    const fields = {
        email: rawEmail,
        emailHash,
        emailDomain: domain,
        company_id: company._id,
        name: existing?.name || `${String(company.name || '').trim()} admin`,
        role: 'admin',
        employeeType: 'supervisor',
        isActive: true,
        terminalId: formatTerminalId(terminalSeq)
    };
    // Supervisors start with the shared staff password too (2026-12-16);
    // one they already have is kept.
    const startPassword = DEFAULT_STAFF_PASSWORD && !(existing && (await Employee.exists({ _id: existing._id, passwordHash: { $nin: [null, ''] } })));
    const withPassword = startPassword ? { ...fields, passwordHash: hashPassword(DEFAULT_STAFF_PASSWORD), passwordIsDefault: true } : fields;
    if (existing) {
        existing.set(withPassword);
        await existing.save();
    } else {
        await Employee.create(withPassword);
    }
    // Tell them they have an account and how to sign in. Not awaited: SMTP can
    // take minutes, and a failed email must not undo the account.
    sendWelcomeEmail({ to: rawEmail, name: existing?.name, companyName: company.name, employeeType: 'supervisor', password: startPassword ? DEFAULT_STAFF_PASSWORD : undefined })
        .catch((err: any) => console.error('Welcome email failed:', err));
    return '';
};

// Don't update password on this
exports.updateCompany = async (req: any, res: any, next: any) => {
    try {
        const doc = await Company.findByIdAndUpdate(req.params.id, req.body, {
            new: true,
            runValidators: true
        });
        if (!doc) {
            return next(new AppError(404, 'fail', 'No document found with that id'), req, res, next);
        }

        // Adding/changing the company's admin email also provisions it as
        // the company's Supervisor (same as on creation).
        let warning = '';
        if (req.body?.email) {
            try {
                warning = await ensureDefaultSupervisor(doc, req.body.email);
            } catch (provisionErr) {
                console.error('Default supervisor provisioning failed:', provisionErr);
            }
        }

        res.status(200).json({
            status: 'success',
            data: {
                doc
            },
            warning
        });
    } catch (error) {
        next(error);
    }
};
exports.deleteCompany = base.deleteOne(Company);
exports.addCompany = async(req: any, res: any, next: any) => {
    try {
        const company = await Company.findOne({ name: req.body.name });
        if(company) {
            return next(new AppError(400, 'fail', 'Already exists the company'), req, res, next);
        }

        // Create company without any blockchain keys or on-chain minting.
        // Force the role to 'company' — only the built-in admin account is 'super',
        // and clients must not be able to self-assign an elevated role.
        // Default the Process Step Labels grid to a single step named after
        // the company itself, rather than the schema's blank placeholder, so
        // a freshly-registered company already has one usable entry instead
        // of an empty/unlabeled tile.
        const doc = await Company.create({
            ...req.body,
            role: 'company',
            // A company created here is always created by the super admin
            // (POST /company has no self-signup path), so it's approved
            // immediately rather than sitting in a manual-approval queue.
            isVerified: true,
            processSteps: [{ entity: String(req.body?.name || '').trim(), type: 'general' }]
        });

        // The company is a brand: its brand profile starts with the name,
        // tagline and logo given here (Brands page, Add brand).
        try {
            const nameKey = String(doc.name || '').trim().toLowerCase();
            if (nameKey) {
                await Brand.create({
                    company_id: doc._id,
                    name: String(doc.name).trim(),
                    nameKey,
                    tagline: String(req.body?.title || req.body?.tagline || '').trim().slice(0, 500),
                    logoUrl: String(req.body?.logo || req.body?.logoUrl || '').trim().slice(0, 500),
                    detail: String(req.body?.detail || '').trim().slice(0, 1000),
                });
            }
        } catch (brandErr) {
            console.error('Brand profile creation failed:', brandErr);
        }

        // Best-effort: provision a default Supervisor employee from the
        // company's own contact email, so a freshly-registered company has
        // someone who can sign in to the dashboard immediately rather than
        // needing a pre-existing employee to invite them. Never blocks
        // company creation itself — email is optional on Company.
        let warning = '';
        try {
            warning = await ensureDefaultSupervisor(doc, req.body?.email);
        } catch (provisionErr) {
            console.error('Default supervisor provisioning failed:', provisionErr);
        }

        res.status(200).json({
            status: 'success',
            data: {
                doc
            },
            warning
        });

    } catch (error) {
        next(error);
    }
};

// Resolves which Company doc a process-steps request is scoped to, and
// whether the requester may WRITE to it. Mirrors
// employeeAuditLogController.resolveCompanyScope's actorKind branching, but
// returns the full Company doc since callers read/write processSteps
// directly on it.
const resolveProcessStepsActor = async (req: any) => {
    if (req.user.actorKind === 'Company') {
        const company = await Company.findById(req.user.id);
        // The super admin sees the workflows, brand details and page design of
        // any company (?companyId= or companyId in the body) but changes none
        // of them: only the company's own Supervisor does (2026-12-21).
        const target = String(req.query?.companyId || req.body?.companyId || '');
        if (company?.role === 'super' && target && require('mongoose').Types.ObjectId.isValid(target)) {
            const other = await Company.findById(target);
            return { company: other, canWrite: false, canWriteSteps: false, readOnly: true };
        }
        // A platform super-admin (role: 'super') still owns its own company
        // doc/products (see employeeController's cross-company visibility for
        // the *elevated* side of 'super' — this is the other direction: it
        // must not lose its own company-scoped features, process steps
        // included, just for holding that extra privilege).
        if (!company) {
            return { company: null, canWrite: false };
        }
        return { company, canWrite: true, canWriteSteps: true };
    }
    // Employee: any employeeType may READ. Writing: the workflows, every
    // employee of the company (client 2026-12-17, canWriteSteps); the brand
    // details and the page design, only a Supervisor (canWrite).
    const employee = await Employee.findById(req.user.id).select('company_id employeeType');
    if (!employee) {
        return { company: null, canWrite: false };
    }
    const company = await Company.findById(employee.company_id);
    return { company, canWrite: employee.employeeType === 'supervisor', canWriteSteps: !!company };
};

const BRAND_FIELDS = ['name', 'detail', 'websiteUrl', 'logoUrl', 'coverUrl'];
const cleanBrand = (raw: any) => {
    const brand: any = {};
    BRAND_FIELDS.forEach((key) => { brand[key] = String(raw?.[key] ?? '').trim().slice(0, key === 'detail' ? 1000 : 500); });
    return brand;
};

// The brand details new products start from. A company that has not saved
// any yet gets the brand of its most recent product, so existing customers
// do not have to type it in again.
exports.getBrand = async (req: any, res: any, next: any) => {
    try {
        const { company } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        let brand = cleanBrand(company.brand);
        let saved = BRAND_FIELDS.some((key) => brand[key]);
        if (!saved) {
            const latest = await Product.findOne({ company_id: company._id, is_deleted: { $ne: true }, 'brandInfo.name': { $gt: '' } })
                .sort({ _id: -1 }).select('brandInfo').lean();
            brand = latest ? cleanBrand(latest.brandInfo) : { ...brand, name: String(company.name || '').trim() };
        }
        res.status(200).json({ status: 'success', data: { brand, saved } });
    } catch (error) {
        next(error);
    }
};

exports.updateBrand = async (req: any, res: any, next: any) => {
    try {
        const { company, canWrite } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        if (!canWrite) {
            return next(new AppError(403, 'fail', 'Only a Supervisor or company admin may change the brand details'), req, res, next);
        }
        const brand = cleanBrand(req.body?.brand);
        if (!brand.name) {
            return next(new AppError(400, 'fail', 'Please enter the brand name'), req, res, next);
        }
        // updateOne, not save(): older company docs can fail unrelated validation.
        await Company.updateOne({ _id: company._id }, { $set: { brand } });
        res.status(200).json({ status: 'success', data: { brand, saved: true } });
    } catch (error) {
        next(error);
    }
};

// The signed-in company's (or employee's company's) DPP theme.
exports.getDppTheme = async (req: any, res: any, next: any) => {
    try {
        const { company } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        res.status(200).json({ status: 'success', data: { dppTheme: normalizeDppTheme(company.dppTheme) } });
    } catch (error) {
        next(error);
    }
};

exports.updateDppTheme = async (req: any, res: any, next: any) => {
    try {
        const { company, canWrite } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        if (!canWrite) {
            return next(new AppError(403, 'fail', 'Only a Supervisor or company admin may change the product page design'), req, res, next);
        }
        const dppTheme = normalizeDppTheme(req.body?.dppTheme);
        // updateOne, not save(): older company docs can fail unrelated validation.
        await Company.updateOne({ _id: company._id }, { $set: { dppTheme } });
        res.status(200).json({ status: 'success', data: { dppTheme } });
    } catch (error) {
        next(error);
    }
};

// Public: the theme the shopper's product page should use for one brand.
// Only the design is returned, never anything else about the company.
exports.getPublicDppTheme = async (req: any, res: any, next: any) => {
    try {
        // ?brand=<name>: the design of that brand of the company (a company
        // can have several). Without it — older app builds — the company's
        // only brand, or the design it saved before brands existed.
        const { themeForBrand } = require('./brandController');
        res.status(200).json({ status: 'success', data: { dppTheme: await themeForBrand(req.params.id, req.query?.brand) } });
    } catch (error) {
        next(error);
    }
};

exports.getProcessSteps = async (req: any, res: any, next: any) => {
    try {
        const { company } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        res.status(200).json({
            status: 'success',
            data: {
                processSteps: company.processSteps || []
            }
        });
    } catch (error) {
        next(error);
    }
};

exports.updateProcessSteps = async (req: any, res: any, next: any) => {
    try {
        const { company, canWriteSteps } = await resolveProcessStepsActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        if (!canWriteSteps) {
            return next(new AppError(403, 'fail', 'This account may not edit these workflows'), req, res, next);
        }

        const steps = Array.isArray(req.body?.processSteps) ? req.body.processSteps : null;
        if (!steps || steps.length < 1 || steps.length > 18) {
            return next(new AppError(400, 'fail', 'processSteps must be an array of 1 to 18 steps'), req, res, next);
        }

        const cleaned = steps.map((step: any) => ({
            entity: String(step?.entity || '').trim(),
            type: String(step?.type || '').trim()
        }));

        const invalidIndex = cleaned.findIndex((step: any) => !step.entity || !step.type);
        if (invalidIndex !== -1) {
            return next(new AppError(400, 'fail', `Step ${invalidIndex + 1} needs both an entity and a type`), req, res, next);
        }

        const invalidTypeIndex = cleaned.findIndex((step: any) => !PROCESS_STEP_TYPE_KEYS.includes(step.type));
        if (invalidTypeIndex !== -1) {
            return next(new AppError(400, 'fail', `Step ${invalidTypeIndex + 1} has an unrecognised type`), req, res, next);
        }

        // The list the editor started from, when it is sent: several people
        // can edit, and a save never silently undoes someone else's.
        const before = Array.isArray(req.body?.previousSteps) ? req.body.previousSteps : null;
        const plain = (list: any[]) => JSON.stringify((list || []).map((x: any) => [String(x?.entity || '').trim(), String(x?.type || '').trim()]));
        if (before && plain(before) !== plain(company.processSteps)) {
            return res.status(409).json({
                status: 'fail',
                message: 'Someone else has just changed these workflows',
                data: { processSteps: company.processSteps || [] }
            });
        }

        company.processSteps = cleaned;
        await company.save();

        res.status(200).json({
            status: 'success',
            data: {
                processSteps: company.processSteps
            }
        });
    } catch (error) {
        next(error);
    }
};



// exports.getCompanyByWallet = async(req: any, res: any, next: any) => {
//     try {
//         const doc = await Company.findOne({ wallet: req.params.wallet});

//         res.status(200).json({
//             status: 'success',
//             data: {
//                 doc
//             }
//         });
//     } catch (error) {
//         next(error);
//     }
// };


exports.getProductsByCompanyId = async(req:any,res:any,next:any) => {
    try 
    {
        const user_id = req.query.user_id;
        console.log('user_id',user_id)
        const company_products = await QRcode.find({company_id:mongoose.Types.ObjectId(user_id)})
       

        let products = [];
        let count:any = {}

        for(const info of company_products) {   
            if(count[info.product_id]) {
                count[info.product_id] ++;
            }
            else {
                count[info.product_id] = 1; 
                const product = await Product.findById(info.product_id)
                products.push(product)
            }
        }
        res.status(200).json({
            status:'success',
            data:{
                products,
                count,
                company_products
            }
        })
    }
    catch(err) {
        console.log('error',err)
        next(err)
    }
}

// @deprecated Password-based company/brand login. Superseded for passwordless
// sign-in by /auth/google, /auth/apple, /auth/otp/* (which link to an
// existing Company by email but never auto-create one). Kept mounted so
// already-installed app/web builds don't hard-break mid-rollout.
exports.login = async(req: any, res: any, next: any) => {
    try {
        console.log("login")
        const user = await Company.findOne({ name: req.body.name, password: req.body.password });
        let ismobile = req.body.mobile;

        if(!user) {
           return res.status(404).json({
                status: 'failed',
                message: 'User name or password is wrong!'
            });    
        }

        // Build encrypted data without any blockchain token id.
        const stringdata = JSON.stringify({
            user_id: user._id,
        });
        const encryptData = encrypt(stringdata);

        const qrcodeImage = await qrcode.toDataURL('https://4dveritaspublic.com?qrcode=' + encryptData);

        const company_products = await QRcode.find({ company_id: user._id });

        user.privateKey = undefined;
        let doc = {
            qrcode: qrcodeImage,
            products: company_products,
            ...user._doc
        };

        res.status(200).json({
            status: 'success',
            data: {
                doc
            }
        });
    } catch (error) {
        next(error);
    }
};

exports.verify = async(req: any, res: any, next: any) => {
    try {
        const doc = await Company.findByIdAndUpdate(req.params.id, { isVerified: true }, {
            new: true,
            runValidators: true
        });

        if (!doc) {
            return next(new AppError(404, 'fail', 'No document found with that id'), req, res, next);
        }

        res.status(200).json({
            status: 'success',
            data: {
                doc
            }
        });
    } catch (error) {
        next(error);
    }
};