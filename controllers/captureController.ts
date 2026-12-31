const Company = require('../models/companyModel');
const Employee = require('../models/employeeModel');
const CaptureRecord = require('../models/captureRecordModel');
const Product = require('../models/productModel');
const mongoose = require('mongoose');
const AppError = require('../utils/appError');
const { getNextSequence } = require('../models/counterModel');
const { deriveEntityCode } = require('../utils/idFormat');

// Matches CaptureRecord.identifierType's enum — 'securityQr' isn't included
// since it's never actually distinguishable from 'qr' at capture time (both
// are QR-shaped codes resolved the same way; see the app's
// verifyScannedCode), it's only a labeling distinction in the print dialog.
const ALLOWED_IDENTIFIER_TYPES = ['qr', 'barcode', 'nfc', 'rfid', 'gs1dl'];

// YYYYMMDD in the capturing device's local day — the app sends its
// Date.getTimezoneOffset() as tzOffset (JST = -540). Without it (older app
// builds) this falls back to UTC, which split a Japanese morning's captures
// into the previous day and hid them from "today".
const dateKeyFor = (date: Date, tzOffset?: any): string => {
    const offset = Number(tzOffset);
    const local = Number.isFinite(offset) && Math.abs(offset) <= 14 * 60
        ? new Date(date.getTime() - offset * 60000)
        : date;
    const y = local.getUTCFullYear();
    const m = String(local.getUTCMonth() + 1).padStart(2, '0');
    const d = String(local.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
};

// Resolves the requesting Employee + their Company. Every capture route is
// Employee-actor only (see captureRoutes.ts) — there is no Company-actor
// branch here, unlike resolveProcessStepsActor in companyController.ts,
// since captures are recorded from the mobile app's employee session only.
const resolveEmployeeActor = async (req: any) => {
    const employee = await Employee.findById(req.user.id);
    if (!employee) return { employee: null, company: null };
    const company = await Company.findById(employee.company_id);
    if (!company) return { employee, company: null };
    return { employee, company };
};

exports.create = async (req: any, res: any, next: any) => {
    try {
        const { employee, company } = await resolveEmployeeActor(req);
        if (!employee || !company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }

        const stepIndex = Number(req.body?.stepIndex);
        // A company with no process steps yet still gets a single default
        // step, so a worker's captures are recorded and counted instead of
        // every one failing with "Invalid stepIndex".
        const steps = company.processSteps?.length ? company.processSteps : [{ entity: company.name || '', type: 'general' }];
        if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= steps.length) {
            return next(new AppError(400, 'fail', 'Invalid stepIndex'), req, res, next);
        }

        const rawValue = String(req.body?.rawValue || '').trim();
        if (!rawValue) {
            return next(new AppError(400, 'fail', 'rawValue is required'), req, res, next);
        }

        const identifierType = ALLOWED_IDENTIFIER_TYPES.includes(req.body?.identifierType) ? req.body.identifierType : 'qr';

        // Idempotent retries: the same press (same clientCaptureId from the
        // same worker) returns the record already saved, without taking a new
        // reference number.
        const clientCaptureId = typeof req.body?.clientCaptureId === 'string'
            ? req.body.clientCaptureId.trim().slice(0, 64)
            : '';
        if (clientCaptureId) {
            const existing = await CaptureRecord.findOne({ employee_id: employee._id, clientCaptureId });
            if (existing) {
                return res.status(200).json({ status: 'success', data: { doc: existing }, duplicate: true });
            }
        }

        const step = steps[stepIndex];
        const dateKey = dateKeyFor(new Date(), req.body?.tzOffset);
        const refCode = deriveEntityCode(step.entity);

        const seq = await getNextSequence(`ref:${company._id}:${stepIndex}:${dateKey}`);
        const refNumber = `${refCode}-${stepIndex + 1}-${dateKey}-${String(seq).padStart(3, '0')}`;

        const location = req.body?.location && typeof req.body.location === 'object'
            ? {
                latitude: req.body.location.latitude ?? null,
                longitude: req.body.location.longitude ?? null,
                accuracy: req.body.location.accuracy ?? null,
                address: String(req.body.location.address || ''),
            }
            : undefined;
        const device = req.body?.device && typeof req.body.device === 'object'
            ? {
                model: req.body.device.model || '',
                os: req.body.device.os || '',
                osVersion: req.body.device.osVersion || '',
            }
            : undefined;

        const workerLabel = employee.name || employee.employeeCode || (employee.email ? employee.email.split('@')[0] : 'Unknown');

        let doc: any;
        try {
            doc = await CaptureRecord.create({
            ...(clientCaptureId ? { clientCaptureId } : {}),
            company_id: company._id,
            employee_id: employee._id,
            stepIndex,
            stepEntity: step.entity,
            stepType: step.type,
            refCode,
            seq,
            dateKey,
            refNumber,
            rawValue,
            identifierType,
            imagePath: String(req.body?.imagePath || ''),
            productId: String(req.body?.productId || ''),
            qrcodeId: String(req.body?.qrcodeId || ''),
            productImage: String(req.body?.productImage || ''),
            location,
            device,
            terminalId: employee.terminalId || '',
            workerLabel,
            });
        } catch (createError: any) {
            // Two copies of the same press arrived at once: the unique index
            // let only one in; answer with that one.
            if (clientCaptureId && createError?.code === 11000) {
                const existing = await CaptureRecord.findOne({ employee_id: employee._id, clientCaptureId });
                if (existing) return res.status(200).json({ status: 'success', data: { doc: existing }, duplicate: true });
            }
            throw createError;
        }

        res.status(201).json({
            status: 'success',
            data: { doc }
        });
    } catch (error) {
        next(error);
    }
};

// Which captures a read request may see. Read access also covers the web
// dashboard: a Company actor sees its own company's captures, and the super
// admin sees every company's (optionally narrowed with ?company_id=).
// ?mine=true — an employee's own captures only (the web dashboard for a
// working employee); the app's capture screens keep the company-wide view.
const resolveReadScope = async (req: any) => {
    let company: any = null;
    if (req.user.actorKind === 'Company') {
        company = await Company.findById(req.user.id).select('role');
    } else {
        ({ company } = await resolveEmployeeActor(req));
    }
    if (!company) return { company: null, isSuper: false, filter: null };
    const isSuper = req.user.actorKind === 'Company' && company.role === 'super';

    const filter: any = {};
    if (!isSuper) {
        filter.company_id = company._id;
    } else if (req.query?.company_id) {
        filter.company_id = String(req.query.company_id);
    }
    if (req.query?.mine === 'true' && req.user.actorKind === 'Employee') {
        filter.employee_id = req.user.id;
    }
    return { company, isSuper, filter };
};

// GET /captures/count — total captures in the requester's scope (dashboard
// "Total Captures" card). Same scoping as list, without its row limit.
exports.count = async (req: any, res: any, next: any) => {
    try {
        const { company, filter } = await resolveReadScope(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        const total = await CaptureRecord.countDocuments(filter);
        res.status(200).json({ status: 'success', data: { total } });
    } catch (error) {
        next(error);
    }
};

// GET /captures/stats — dashboard figures for the requester's scope: totals,
// captures per day (last 30 days) and per country. A capture's place is an address like
// "Frankfurt, DE", resolved in the app.
exports.stats = async (req: any, res: any, next: any) => {
    try {
        const { company, filter } = await resolveReadScope(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }
        const docs = await CaptureRecord.find(filter).select('capturedAt location.address productId rawValue flagged').lean();

        const DAYS = 30;
        // Days in the viewer's time zone (?tz = the browser's
        // getTimezoneOffset() in minutes; none = UTC): a scan just after
        // midnight in Paris belongs to that day, not the one before (2026-12-17).
        const tzRaw = Number(req.query?.tz);
        const tzOff = Number.isFinite(tzRaw) && Math.abs(tzRaw) <= 14 * 60 ? tzRaw : 0;
        const dayKeyOf = (t: Date) => new Date(t.getTime() - tzOff * 60000).toISOString().slice(0, 10);
        const startShifted = new Date(Date.now() - tzOff * 60000);
        startShifted.setUTCHours(0, 0, 0, 0);
        startShifted.setUTCDate(startShifted.getUTCDate() - (DAYS - 1));
        const since = new Date(startShifted.getTime() + tzOff * 60000);
        const dayMap: any = {};
        const countryMap: any = {};
        const products = new Set();
        const codes = new Set();
        const regionNames = new (Intl as any).DisplayNames(['en'], { type: 'region' });
        docs.forEach((d: any) => {
            if (d.productId) products.add(String(d.productId));
            if (d.rawValue) codes.add(d.rawValue);
            if (d.capturedAt && new Date(d.capturedAt) >= since) {
                const key = dayKeyOf(new Date(d.capturedAt));
                dayMap[key] = (dayMap[key] || 0) + 1;
            }
            const code = (String(d.location?.address || '').split(',').pop() || '').trim();
            if (!code) return;
            let country = code;
            try {
                country = regionNames.of(code.toUpperCase()) || code;
            } catch (e) {
                // Not a two-letter code: keep the address's own text.
            }
            countryMap[country] = (countryMap[country] || 0) + 1;
        });
        const capturesByDay: any[] = [];
        for (let i = 0; i < DAYS; i++) {
            const dt = new Date(startShifted);
            dt.setUTCDate(startShifted.getUTCDate() + i);
            const key = dt.toISOString().slice(0, 10);
            capturesByDay.push({ date: key, count: dayMap[key] || 0 });
        }
        const countryBreakdown = Object.keys(countryMap)
            .map((country) => ({ country, count: countryMap[country] }))
            .sort((a, b) => b.count - a.count);
        res.status(200).json({ status: 'success', data: { total: docs.length, uniqueProducts: products.size, uniqueCodes: codes.size, toReview: docs.filter((d: any) => d.flagged).length, capturesByDay, countryBreakdown } });
    } catch (error) {
        next(error);
    }
};

exports.list = async (req: any, res: any, next: any) => {
    try {
        const { company, isSuper, filter } = await resolveReadScope(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }

        if (req.query?.stepIndex !== undefined && req.query?.stepIndex !== '') {
            const stepIndex = Number(req.query.stepIndex);
            if (Number.isInteger(stepIndex)) {
                filter.stepIndex = stepIndex;
            }
        }

        if (req.query?.date === 'today' || req.query?.date === undefined) {
            filter.dateKey = dateKeyFor(new Date(), req.query?.tzOffset);
        } else if (req.query?.date === 'week' || req.query?.date === 'month') {
            // From the start of this week (Monday) / month, in the phone's time zone.
            const offsetMin = Number(req.query?.tzOffset) || 0;
            const local = new Date(Date.now() - offsetMin * 60000);
            const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), req.query.date === 'month' ? 1 : local.getUTCDate() - ((local.getUTCDay() + 6) % 7)));
            filter.capturedAt = { $gte: new Date(start.getTime() + offsetMin * 60000) };
        } else if (req.query?.date && req.query.date !== 'all') {
            filter.dateKey = String(req.query.date);
        }

        if (req.query?.flagged === 'true') {
            filter.flagged = true;
        }

        // Optional paging (?skip=&limit=) for lists that load as they scroll;
        // without it the newest rows up to the cap are returned, as before.
        const cap = req.user.actorKind === 'Company' ? 1000 : 200;
        const pageLimit = Number(req.query?.limit);
        const paged = Number.isInteger(pageLimit) && pageLimit > 0;
        const limit = paged ? Math.min(pageLimit, cap) : cap;
        const skip = paged ? Math.max(0, Number(req.query?.skip) || 0) : 0;
        let docs: any[] = await CaptureRecord.find(filter).sort({ capturedAt: -1 }).skip(skip).limit(paged ? limit + 1 : limit).lean();
        const hasMore = paged && docs.length > limit;
        if (hasMore) docs = docs.slice(0, limit);
        // The whole count, so the app shows "1 - 6 of 23", not "10+" (2026-12-02).
        const total = paged ? (hasMore ? await CaptureRecord.countDocuments(filter) : skip + docs.length) : docs.length;

        // What the app's capture card and review rows show for each capture.
        const productIds = [...new Set(docs.map((d) => d.productId).filter((id) => mongoose.Types.ObjectId.isValid(id)))];
        if (productIds.length) {
            const products = await Product.find({ _id: { $in: productIds } }).select('name images color size').lean();
            const byId: any = {};
            products.forEach((p: any) => { byId[String(p._id)] = { name: p.name || '', images: p.images, color: p.color || '', size: p.size || '' }; });
            docs = docs.map((d) => ({ ...d, product: byId[d.productId] || null }));
        }
        // The item's passport ID (as on Scans and security): by its QR number,
        // else by the scanned code.
        if (docs.length) {
            try {
                const PMC = require('../models/pmcModel');
                const PmcIdentifier = require('../models/pmcIdentifierModel');
                const byQr: any = {};
                const qrPairs = docs.filter((d) => mongoose.Types.ObjectId.isValid(d.productId) && /^\d+$/.test(String(d.qrcodeId || '')));
                if (qrPairs.length) {
                    const pmcs = await PMC.find({ $or: qrPairs.map((d) => ({ product_id: d.productId, qrcode_id: Number(d.qrcodeId) })) }).select('product_id qrcode_id pmc_code').lean();
                    pmcs.forEach((x: any) => { byQr[`${x.product_id}:${x.qrcode_id}`] = x.pmc_code; });
                }
                const raws = [...new Set(docs.map((d) => String(d.rawValue || '').trim()).filter(Boolean))];
                const byRaw: any = {};
                if (raws.length) {
                    const ids = await PmcIdentifier.find({ raw_value: { $in: raws } }).select('raw_value pmc_id').lean();
                    const pmcs = ids.length ? await PMC.find({ _id: { $in: ids.map((x: any) => x.pmc_id) } }).select('pmc_code').lean() : [];
                    const codeOf: any = {};
                    pmcs.forEach((x: any) => { codeOf[String(x._id)] = x.pmc_code; });
                    ids.forEach((x: any) => { if (codeOf[String(x.pmc_id)]) byRaw[x.raw_value] = codeOf[String(x.pmc_id)]; });
                }
                docs = docs.map((d) => ({ ...d, pmc_code: byQr[`${d.productId}:${d.qrcodeId}`] || byRaw[String(d.rawValue || '').trim()] || '' }));
            } catch (e) {
                console.error('Passport IDs for captures failed:', e);
            }
        }

        // Super admin spans companies — tag each capture with its company name.
        if (isSuper && docs.length) {
            const companies = await Company.find({ _id: { $in: [...new Set(docs.map((d) => String(d.company_id)))] } }).select('name').lean();
            const names: any = {};
            companies.forEach((c: any) => { names[String(c._id)] = c.name; });
            docs = docs.map((d) => ({ ...d, companyName: names[String(d.company_id)] || '' }));
        }

        res.status(200).json({
            status: 'success',
            data: { docs, hasMore, total }
        });
    } catch (error) {
        next(error);
    }
};

exports.toggleFlag = async (req: any, res: any, next: any) => {
    try {
        const { company } = await resolveEmployeeActor(req);
        if (!company) {
            return next(new AppError(404, 'fail', 'No company found for this account'), req, res, next);
        }

        const doc = await CaptureRecord.findOne({ _id: req.params.id, company_id: company._id });
        if (!doc) {
            return next(new AppError(404, 'fail', 'No capture found with that id'), req, res, next);
        }

        doc.flagged = !doc.flagged;
        await doc.save();

        res.status(200).json({
            status: 'success',
            data: { doc }
        });
    } catch (error) {
        next(error);
    }
};
