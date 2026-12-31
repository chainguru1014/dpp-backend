const mongoose = require('mongoose');
const Product = require('../models/productModel');
const User = require('../models/userModel');
const RentalUnit = require('../models/rentalUnitModel');
const Rental = require('../models/rentalModel');
const CleaningBatch = require('../models/cleaningBatchModel');
const StockCount = require('../models/stockCountModel');
const RentalSettings = require('../models/rentalSettingsModel');
const AppError = require('../utils/appError');
const { resolveCompanyScope } = require('../utils/companyScope');
const { createNotification } = require('./notificationController');
const demo = require('../utils/rentalDemo');

// Rentals: the pieces a house rents out, the rentals themselves, cleaning and
// repair batches, stock counts and the house's rental settings.
//   Company / Employee: /rental/...      (staff app and admin panel)
//   User (consumer):    /rental/offer, /rental/my...
// Working employees do the daily work (handovers, returns, moves, cleaning,
// counts); approving, declining, prices and retiring need the company account
// or a Supervisor (scope.canWrite).

const DAY = 24 * 3600 * 1000;
const OPEN = ['requested', 'approved', 'ready', 'active', 'return_planned', 'inspection'];
const HELD = ['approved', 'ready', 'active', 'return_planned', 'inspection'];
const OUT = ['active', 'return_planned'];
const ok = (res: any, data: any, code = 200) => res.status(code).json({ status: 'success', data });
const fail = (code: number, message: string, extra?: any) => {
    const e: any = new AppError(code, 'fail', message);
    if (extra) e.extra = extra;
    return e;
};
const text = (v: any, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
const isId = (v: any) => mongoose.Types.ObjectId.isValid(String(v || '')) && String(v).length === 24;
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const fmtDay = (d: any) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const scopeOf = async (req: any) => {
    const scope = await resolveCompanyScope(req);
    if (!scope.allowed) throw fail(403, 'You do not have access to rentals.');
    // Test mode: a company with no products of its own (the platform's own
    // staff test account) works on the sample house's rentals.
    if (scope.companyId) scope.companyId = await demo.demoHouseFor(scope.companyId);
    if (scope.companyId) await demo.ensureCompanyDemo(scope.companyId);
    else await demo.ensureAnyDemo();
    return scope;
};
const inScope = (scope: any) => (scope.companyId ? { company_id: scope.companyId } : {});
const needWrite = (scope: any) => { if (!scope.canWrite) throw fail(403, 'Only a Supervisor can do this.'); };
const actorName = (req: any) => text(req.user?.name, 80) || (req.user?.actorKind === 'Company' ? 'Boutique' : 'Staff');
const wrap = (fn: any) => async (req: any, res: any, next: any) => {
    try { await fn(req, res, next); } catch (err: any) {
        if (err && err.extra) return res.status(err.statusCode || 400).json({ status: 'fail', message: err.message, ...err.extra });
        next(err);
    }
};

/** Overdue, days late and the late fee, worked out when read. */
const decorate = (r: any, fees?: any) => {
    const o = typeof r.toObject === 'function' ? r.toObject() : { ...r };
    const now = Date.now();
    const until = new Date(o.until).getTime();
    o.days = Math.max(1, Math.round((until - new Date(o.from).getTime()) / DAY));
    o.overdue = OUT.includes(o.status) && until < now;
    o.daysLate = o.overdue ? Math.max(1, Math.floor((now - until) / DAY)) : 0;
    o.lateFee = o.daysLate * (fees?.late ?? 25);
    o.dueToday = OUT.includes(o.status) && startOfDay().getTime() === startOfDay(new Date(o.until)).getTime();
    o.pickupToday = ['approved', 'ready'].includes(o.status) && startOfDay().getTime() >= startOfDay(new Date(o.from)).getTime();
    o.pickupLate = ['approved', 'ready'].includes(o.status) && startOfDay().getTime() > startOfDay(new Date(o.from)).getTime();
    return o;
};

const findByKey = async (Model: any, key: any, filter: any, field: string) => {
    const k = text(key, 60);
    const or: any[] = [{ [field]: k }, { [field]: k.toUpperCase() }];
    if (isId(k)) or.push({ _id: k });
    return Model.findOne({ ...filter, $or: or });
};

const notifyUser = (rental: any, title: string, message: string, level = 'info') => {
    if (!rental.user_id) return;
    createNotification({
        audience: 'user',
        recipient: { kind: 'User', id: rental.user_id, email: rental.consumer?.email || '', name: rental.consumer?.name || '' },
        type: 'lifecycle_updated', level, title, message,
        data: { rentalId: rental._id, ref: rental.ref, kind: 'rental' }
    });
};
const notifyCompany = (companyId: any, title: string, message: string, data: any = {}) => createNotification({
    audience: 'company', recipient: { kind: 'Company', id: companyId }, type: 'system', title, message,
    data: { kind: 'rental', ...data }
});

const setUnits = async (ids: any[], set: any, historyText?: string, extra: any = {}) => {
    const clean = ids.filter(Boolean);
    if (!clean.length) return;
    const update: any = { $set: set };
    if (historyText) update.$push = { history: { text: historyText, place: extra.place || set.place || '', by: extra.by || '', ref: extra.ref || '', at: new Date() } };
    if (extra.inc) update.$inc = extra.inc;
    await RentalUnit.updateMany({ _id: { $in: clean } }, update);
};

// ───────────────────────── Summary (Home, Inventory) ─────────────────────────

exports.summary = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const f = inScope(scope);
    const now = new Date();
    const today = startOfDay();
    const tomorrow = new Date(today.getTime() + DAY);
    const in7 = new Date(today.getTime() + 8 * DAY);
    const [byStatus, byPlace, rentals, batches, deliveries, lastCount] = await Promise.all([
        RentalUnit.aggregate([{ $match: f }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
        RentalUnit.aggregate([{ $match: { ...f, status: { $in: ['available', 'reserved', 'inspection', 'cleaning', 'repair'] } } }, { $group: { _id: { place: '$place', status: '$status' }, n: { $sum: 1 } } }]),
        Rental.find({ ...f, status: { $in: OPEN.concat(['completed']) } }).select('status from until extension items.unit_id createdAt returnCheck ref consumer.name').lean(),
        CleaningBatch.find({ ...f, status: { $in: ['to_send', 'sent'] } }).select('ref status backBy items.result partner kind').lean(),
        RentalUnit.aggregate([{ $match: { ...f, status: 'on_the_way', delivery: { $ne: '' } } }, { $group: { _id: { delivery: '$delivery', from: '$deliveryFrom', place: '$place', product: '$productName' }, n: { $sum: 1 } } }]),
        StockCount.findOne(f).sort({ createdAt: -1 }).lean()
    ]);
    const units: any = { total: 0 };
    byStatus.forEach((s: any) => { units[s._id] = s.n; if (s._id !== 'retired') units.total += s.n; });
    const places: any = {};
    byPlace.forEach((p: any) => { const k = p._id.place || '–'; places[k] = places[k] || { place: k, total: 0 }; places[k][p._id.status] = p.n; places[k].total += p.n; });
    const r = rentals.map((x: any) => decorate(x));
    const count = (fn: any) => r.filter(fn).length;
    const requests = r.filter((x: any) => x.status === 'requested').sort((a: any, b: any) => +new Date(a.createdAt) - +new Date(b.createdAt));
    const overdue = r.filter((x: any) => x.overdue).sort((a: any, b: any) => +new Date(a.until) - +new Date(b.until));
    const completed = r.filter((x: any) => x.status === 'completed');
    const onTime = completed.length ? Math.round(100 * completed.filter((x: any) => !x.returnCheck?.at || new Date(x.returnCheck.at).getTime() <= new Date(x.until).getTime() + DAY).length / completed.length) : 100;
    ok(res, {
        units,
        places: Object.values(places),
        rentals: {
            requests: requests.length,
            oldestRequest: requests[0]?.createdAt || null,
            extensionAsked: count((x: any) => OUT.includes(x.status) && x.extension?.status === 'asked'),
            handoversToday: count((x: any) => ['approved', 'ready'].includes(x.status) && new Date(x.from) < tomorrow),
            handoverPieces: r.filter((x: any) => ['approved', 'ready'].includes(x.status) && new Date(x.from) < tomorrow).reduce((n: number, x: any) => n + (x.items?.length || 0), 0),
            returnsToday: count((x: any) => OUT.includes(x.status) && new Date(x.until) >= today && new Date(x.until) < tomorrow),
            overdue: overdue.length,
            oldestOverdue: overdue[0]?.until || null,
            overdueRef: overdue[0]?.ref || '',
            dueIn7: count((x: any) => OUT.includes(x.status) && new Date(x.until) >= now && new Date(x.until) < in7),
            inspection: count((x: any) => x.status === 'inspection'),
            active: count((x: any) => HELD.includes(x.status)),
            onRent: count((x: any) => OUT.includes(x.status)),
            completed: completed.length,
            onTime
        },
        batches: {
            toSend: batches.filter((b: any) => b.status === 'to_send').length,
            sent: batches.filter((b: any) => b.status === 'sent').length,
            late: batches.filter((b: any) => b.status === 'sent' && b.backBy && new Date(b.backBy) < startOfDay()).length,
            notBack: batches.reduce((n: number, b: any) => n + (b.items || []).filter((i: any) => i.result === 'not_back').length, 0),
            open: batches.map((b: any) => ({ ref: b.ref, _id: b._id, partner: b.partner, status: b.status, kind: b.kind, backBy: b.backBy, back: (b.items || []).filter((i: any) => i.result === 'back').length, total: (b.items || []).length }))
        },
        deliveries: deliveries.map((d: any) => ({ delivery: d._id.delivery, from: d._id.from, place: d._id.place, productName: d._id.product, pieces: d.n })),
        lastCount: lastCount ? { place: lastCount.place, at: lastCount.createdAt, found: (lastCount.found || []).length, expected: lastCount.expected, missing: (lastCount.missing || []).length } : null,
        canWrite: !!scope.canWrite
    });
});

// ───────────────────────────────── Pieces ─────────────────────────────────

exports.listUnits = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const filter: any = { ...inScope(scope) };
    const status = text(req.query.status, 200);
    let late = false;
    if (status && status !== 'all') {
        const list = status.split(',').map((s) => s.trim()).filter(Boolean);
        if (list.includes('late')) late = true;
        const real = list.filter((s) => s !== 'late');
        filter.status = { $in: late ? real.concat(['on_rent']) : real };
    } else {
        filter.status = { $ne: 'retired' };
    }
    const place = text(req.query.place, 200);
    if (place && place !== 'all') filter.place = { $in: place.split('|') };
    if (isId(req.query.product)) filter.product_id = req.query.product;
    const q = text(req.query.q, 80);
    if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const rentals = await Rental.find({ ...inScope(scope), 'consumer.name': rx, status: { $in: HELD } }).select('items.unit_id').lean();
        const ids = rentals.flatMap((r: any) => (r.items || []).map((i: any) => i.unit_id)).filter(Boolean);
        filter.$or = [{ code: rx }, { productName: rx }, { size: rx }, { place: rx }, { _id: { $in: ids } }];
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 30));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    // Newest activity first, so the list mixes every status (design A03).
    let items = await RentalUnit.find(filter).sort(req.query.order === 'recent' ? { updatedAt: -1, _id: -1 } : { 'lastScan.at': -1, updatedAt: -1 })
        .populate({ path: 'rental_id', select: 'ref consumer status until from' })
        .select('-history').lean();
    items = items.map((u: any) => {
        const r = u.rental_id;
        const o: any = { ...u, rental: r ? { _id: r._id, ref: r.ref, consumer: r.consumer?.name || '', status: r.status, until: r.until, from: r.from, overdue: OUT.includes(r.status) && new Date(r.until).getTime() < Date.now() } : null };
        delete o.rental_id;
        return o;
    });
    // "late": pieces on rent whose rental is overdue.
    if (late && !status.split(',').includes('on_rent')) items = items.filter((u: any) => u.status !== 'on_rent' || u.rental?.overdue);
    const total = items.length;
    ok(res, { items: items.slice(skip, skip + limit), total });
});

// Which pieces are these? Scanned label texts (the code, or a link ending in
// it) and RFID tags (EPC) to the house's pieces, for the staff scan pages.
exports.resolveUnits = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const raw: string[] = (Array.isArray(req.body?.values) ? req.body.values : []).slice(0, 200).map((v: any) => text(v, 300)).filter(Boolean);
    const keys = new Set<string>();
    raw.forEach((v) => {
        const up = v.toUpperCase();
        keys.add(up);
        const tail = up.split(/[/?#=]/).filter(Boolean).pop();
        if (tail) keys.add(tail);
        const m = up.match(/[A-Z]{2,3}-[A-Z]{2,3}-\d{2,4}/);
        if (m) keys.add(m[0]);
    });
    const list = Array.from(keys);
    const units = await RentalUnit.find({ ...inScope(scope), $or: [{ code: { $in: list } }, { epc: { $in: list } }] })
        .select('code epc productName image size place spot status condition rental_id batch_id delivery').lean();
    const found: Record<string, any> = {};
    raw.forEach((v) => {
        const up = v.toUpperCase();
        const u = units.find((x: any) => up === x.code || up === x.epc || up.includes(x.code) || (x.epc && up.includes(x.epc)));
        if (u) found[v] = u.code;
    });
    ok(res, { units, found });
});

/** A code the staff's own house does not know: does another house have it?
 *  Only the house's name and what the code is come back (client 2026-12-24:
 *  testers signed in to the wrong house saw "Code not registered"). */
exports.whose = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const up = text(req.body?.value, 120).toUpperCase();
    if (!up) return ok(res, { found: false });
    const CircularRequest = require('../models/circularRequestModel');
    const other = scope.companyId ? { company_id: { $ne: scope.companyId } } : {};
    const tail = up.split(/[/?#=]/).filter(Boolean).pop() || up;
    const [rental, unit, request] = await Promise.all([
        /^RN-\d+$/.test(tail) ? Rental.findOne({ ...other, ref: tail }).select('company_id status').lean() : null,
        RentalUnit.findOne({ ...other, $or: [{ code: tail }, { epc: up }] }).select('company_id status').lean(),
        /^(RPR|RSL|RCY)-\d+/.test(tail) ? CircularRequest.findOne({ ...other, ref: tail.split('/')[0] }).select('company_id stage').lean() : null
    ]);
    const hit: any = rental || unit || request;
    if (!hit?.company_id) return ok(res, { found: false });
    ok(res, { found: true, kind: rental ? 'rental' : unit ? 'piece' : 'request', house: await demo.houseNameOf(hit.company_id) });
});

/** How many of the house's pieces carry an RFID/NFC tag: with none, the
 *  staff scan pages offer the camera and typing only (2026-12-24). */
exports.tags = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const tagged = await RentalUnit.countDocuments({ ...inScope(scope), epc: { $nin: [null, ''] }, status: { $ne: 'retired' } });
    ok(res, { tagged });
});

exports.getUnit = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const unit = await findByKey(RentalUnit, req.params.key, inScope(scope), 'code');
    if (!unit) throw fail(404, 'This piece could not be found.');
    const [rentals, batches] = await Promise.all([
        Rental.find({ 'items.unit_id': unit._id }).sort({ from: -1 }).limit(30).lean(),
        CleaningBatch.find({ 'items.unit_id': unit._id }).sort({ createdAt: -1 }).limit(20).select('ref partner kind status sentAt completedAt').lean()
    ]);
    const current = rentals.find((r: any) => HELD.includes(r.status));
    const settings = await RentalSettings.findOne({ company_id: unit.company_id }).lean();
    ok(res, {
        unit,
        current: current ? decorate(current, settings?.fees) : null,
        rentals: rentals.map((r: any) => decorate(r, settings?.fees)),
        batches,
        daysOnRent: rentals.filter((r: any) => ['active', 'return_planned', 'inspection', 'completed'].includes(r.status)).reduce((n: number, r: any) => n + Math.max(1, Math.round((new Date(r.until).getTime() - new Date(r.from).getTime()) / DAY)), 0),
        earned: rentals.filter((r: any) => ['active', 'return_planned', 'inspection', 'completed'].includes(r.status)).reduce((n: number, r: any) => n + (r.price || 0) / Math.max(1, (r.items || []).length), 0),
        places: (settings?.places || []).map((p: any) => ({ name: p.name, spots: p.spots || [] })),
        canWrite: !!scope.canWrite
    });
});

exports.addUnits = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    needWrite(scope);
    if (!isId(req.body?.product_id)) throw fail(400, 'Please choose a product.');
    const product = await Product.findOne({ _id: req.body.product_id, ...inScope(scope), is_deleted: { $ne: true } }).select('name images company_id sizes').lean();
    if (!product) throw fail(404, 'This product could not be found.');
    const count = Math.min(50, Math.max(1, Number(req.body.count) || 1));
    const sizes: string[] = Array.isArray(req.body.sizes) && req.body.sizes.length ? req.body.sizes.map((s: any) => text(s, 20)) : [text(req.body.size, 20) || demo.sizesOf(product)[0]];
    const place = text(req.body.place, 80) || 'Milano Boutique';
    const fromDelivery = !!req.body.delivery;
    const house = await demo.houseNameOf(product.company_id);
    const prefix = demo.housePrefix(house);
    const pc = demo.pieceCode(product.name);
    const delivery = fromDelivery ? text(req.body.delivery, 20) || `D-${Date.now() % 1000}` : '';
    const docs: any[] = [];
    for (let i = 0; i < count; i++) {
        docs.push({
            code: await demo.nextUnitCode(prefix, pc), company_id: product.company_id, product_id: product._id,
            productName: product.name, image: demo.firstImage(product), size: sizes[i % sizes.length], place,
            status: fromDelivery ? 'on_the_way' : 'available', delivery, deliveryFrom: text(req.body.deliveryFrom, 80),
            history: [{ text: fromDelivery ? `On the way, delivery ${delivery}` : 'Added for rent', place, by: actorName(req), at: new Date() }]
        });
    }
    const made = await RentalUnit.insertMany(docs);
    ok(res, { items: made, count: made.length }, 201);
});

exports.updateUnit = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const unit = await findByKey(RentalUnit, req.params.key, inScope(scope), 'code');
    if (!unit) throw fail(404, 'This piece could not be found.');
    const action = text(req.body?.action, 30);
    const by = actorName(req);
    const now = new Date();
    if (action === 'move') {
        const place = text(req.body.place, 80);
        if (!place) throw fail(400, 'Please choose the new place.');
        unit.place = place;
        unit.spot = text(req.body.spot, 60);
        unit.lastScan = { at: now, by, place, how: text(req.body.how, 20) || 'Scan' };
        unit.history.push({ text: `Moved to ${place}${unit.spot ? ', ' + unit.spot : ''}`, place, by, at: now });
    } else if (action === 'scan' || action === 'receive') {
        const place = text(req.body.place, 80) || unit.place;
        if (unit.status === 'on_the_way' && unit.delivery) {
            unit.status = 'available';
            unit.history.push({ text: `Received as new, delivery ${unit.delivery}`, place, by, at: now });
            unit.delivery = '';
        }
        unit.place = place;
        if (req.body.spot) unit.spot = text(req.body.spot, 60);
        unit.lastScan = { at: now, by, place, how: text(req.body.how, 20) || 'Scan' };
    } else if (action === 'problem') {
        const t = text(req.body.text, 600);
        if (t.length < 3) throw fail(400, 'Please say what the problem is.');
        unit.problems.push({ text: t, kind: text(req.body.kind, 40), by, at: now });
        unit.history.push({ text: `Problem reported: ${text(req.body.kind, 40) || t.slice(0, 60)}`, place: unit.place, by, at: now });
        if (req.body.toRepair && ['available', 'inspection', 'cleaning'].includes(unit.status)) unit.status = 'repair';
        notifyCompany(unit.company_id, `Problem with ${unit.code}`, `${by}: ${t}`, { unitCode: unit.code });
    } else if (action === 'send_care') {
        // Staff put a piece on the cleaning or repair rail (S15).
        const kind = req.body.kind === 'repair' ? 'repair' : 'cleaning';
        if (!['available', 'inspection', 'cleaning', 'repair'].includes(unit.status)) throw fail(409, 'This piece is out on a rental now.', { code: 'busy' });
        unit.status = kind;
        unit.spot = kind === 'cleaning' ? 'Cleaning rail' : 'Repair rail';
        unit.history.push({ text: kind === 'cleaning' ? 'Put on the cleaning rail' : 'Put on the repair rail', place: unit.place, by, at: now });
    } else if (action === 'ask_retire') {
        unit.history.push({ text: 'Asked to retire', place: unit.place, by, at: now });
        notifyCompany(unit.company_id, `Retire ${unit.code}?`, `${by} asks to retire ${unit.productName} ${unit.code}: ${text(req.body.reason, 300)}`, { unitCode: unit.code });
    } else if (action === 'status') {
        needWrite(scope);
        const status = text(req.body.status, 20);
        if (!['available', 'reserved', 'cleaning', 'repair', 'on_the_way', 'inspection'].includes(status)) throw fail(400, 'Please choose a status.');
        unit.status = status;
        unit.history.push({ text: `Status changed to ${status.replace('_', ' ')}${req.body.reason ? ': ' + text(req.body.reason, 200) : ''}`, place: unit.place, by, at: now });
    } else if (action === 'retire') {
        needWrite(scope);
        if (['reserved', 'on_rent', 'on_the_way'].includes(unit.status) && unit.rental_id) {
            const r = await Rental.findById(unit.rental_id).select('ref consumer status').lean();
            if (r && HELD.includes(r.status)) throw fail(409, 'This piece is reserved.', { code: 'busy', ref: r.ref, rentalId: r._id, consumer: r.consumer?.name || '' });
        }
        unit.status = 'retired';
        unit.retired = { at: now, what: text(req.body.what, 120) || 'Retired' };
        unit.history.push({ text: `Retired: ${unit.retired.what}`, place: unit.place, by, at: now });
    } else if (action === 'condition') {
        unit.condition = text(req.body.condition, 120) || unit.condition;
        unit.history.push({ text: `Condition: ${unit.condition}`, place: unit.place, by, at: now });
    } else {
        throw fail(400, 'Unknown action.');
    }
    await unit.save();
    ok(res, unit);
});

exports.places = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const f = inScope(scope);
    const settingsList = await RentalSettings.find(f).lean();
    const ours = new Set<string>(settingsList.flatMap((s: any) => (s.places || []).map((p: any) => p.name)));
    const [agg, counts, rentals] = await Promise.all([
        RentalUnit.aggregate([{ $match: { ...f, status: { $ne: 'retired' } } }, { $group: { _id: { place: '$place', status: '$status' }, n: { $sum: 1 } } }]),
        StockCount.aggregate([{ $match: f }, { $sort: { createdAt: -1 } }, { $group: { _id: '$place', at: { $first: '$createdAt' }, found: { $first: { $size: '$found' } }, expected: { $first: '$expected' } } }]),
        Rental.find({ ...f, status: { $in: ['approved', 'ready'] }, from: { $lt: new Date(startOfDay().getTime() + DAY) } }).select('pickup.place').lean()
    ]);
    const map: any = {};
    agg.forEach((a: any) => {
        const k = a._id.status === 'on_rent' ? 'With consumers' : (a._id.place || '–');
        map[k] = map[k] || { place: k, pieces: 0, ours: ours.has(k) };
        map[k].pieces += a.n;
        map[k][a._id.status] = (map[k][a._id.status] || 0) + a.n;
    });
    counts.forEach((c: any) => { if (map[c._id]) map[c._id].lastCount = { at: c.at, found: c.found, expected: c.expected }; });
    rentals.forEach((r: any) => { const k = r.pickup?.place; if (map[k]) map[k].rentalsToday = (map[k].rentalsToday || 0) + 1; });
    ok(res, { places: Object.values(map), settingsPlaces: settingsList.flatMap((s: any) => s.places || []) });
});

// ───────────────────────────────── Rentals ─────────────────────────────────

const tabFilter = (tab: string) => {
    const now = new Date();
    const today = startOfDay();
    switch (tab) {
        case 'requests': return { $or: [{ status: 'requested' }, { 'extension.status': 'asked', status: { $in: OUT } }] };
        case 'active': return { status: { $in: HELD } };
        case 'due': return { $or: [{ status: { $in: OUT }, until: { $lt: new Date(today.getTime() + 8 * DAY) } }, { status: 'inspection' }] };
        case 'completed': return { status: 'completed' };
        case 'ended': return { status: { $in: ['completed', 'declined', 'cancelled'] } };
        case 'handovers': return { status: { $in: ['approved', 'ready'] } };
        case 'handovers_done': return { status: { $in: OUT.concat(['inspection', 'completed']) }, 'handover.at': { $gte: new Date(now.getTime() - 7 * DAY) } };
        case 'returns': return { $or: [{ status: 'return_planned' }, { status: 'active', until: { $lt: new Date(today.getTime() + 2 * DAY) } }] };
        // The admin figures, so a click lists exactly the rentals counted
        // (client 2026-12-24); the same rules as the summary below.
        case 'handovers_today': return { status: { $in: ['approved', 'ready'] }, from: { $lt: new Date(today.getTime() + DAY) } };
        case 'returns_today': return { status: { $in: OUT }, until: { $gte: today, $lt: new Date(today.getTime() + DAY) } };
        case 'out': return { status: { $in: OUT } };
        case 'overdue': return { status: { $in: OUT }, until: { $lt: now } };
        case 'inspection': return { status: 'inspection' };
        case 'due7': return { status: { $in: OUT }, until: { $gte: now, $lt: new Date(today.getTime() + 8 * DAY) } };
        case 'returns_done': return { status: { $in: ['inspection', 'completed'] }, 'returnCheck.at': { $gte: new Date(now.getTime() - 7 * DAY) } };
        default: return {};
    }
};

exports.listRentals = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const tab = text(req.query.tab, 20) || 'active';
    const filter: any = { ...inScope(scope), ...tabFilter(tab) };
    const q = text(req.query.q, 80);
    if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$and = [{ $or: [{ ref: rx }, { 'consumer.name': rx }, { 'items.productName': rx }, { 'items.code': rx }] }];
    }
    // The admin panel lists the newest first (client 2026-12-21: recent on
    // top, old at the bottom); the staff app keeps the order of the work.
    const recent = req.query.order === 'recent';
    // Recent = the latest change on top (client 2026-12-23), not the newest made.
    const sort: any = recent ? { updatedAt: -1, _id: -1 } : tab === 'completed' || tab === 'ended' || tab.endsWith('_done') ? { until: -1 } : tab === 'requests' ? { createdAt: 1 } : tab === 'handovers' ? { from: 1 } : { until: 1 };
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 30));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [items, total] = await Promise.all([
        Rental.find(filter).sort(sort).skip(skip).limit(limit).select('-history -messages').lean(),
        Rental.countDocuments(filter)
    ]);
    // The super admin sees every company's rentals: whose each one is.
    const houses: any = {};
    if (!scope.companyId) {
        await Promise.all(Array.from(new Set(items.map((r: any) => String(r.company_id)))).map(async (id: any) => { houses[id] = await demo.houseNameOf(id); }));
    }
    ok(res, { items: items.map((r: any) => ({ ...decorate(r), ...(scope.companyId ? {} : { house: houses[String(r.company_id)] || '' }) })), total });
});

/** Free pieces of a product and size over a period. */
const freeUnits = async (companyId: any, productId: any, size: string, from: Date, until: Date, exceptRental?: any) => {
    const units = await RentalUnit.find({ company_id: companyId, product_id: productId, ...(size ? { size } : {}), status: { $nin: ['retired', 'repair'] } }).select('code size place status condition rentals batch_id').lean();
    const busy = await Rental.find({
        company_id: companyId, status: { $in: HELD }, 'items.unit_id': { $in: units.map((u: any) => u._id) },
        from: { $lt: new Date(until.getTime() + 2 * DAY) }, until: { $gt: new Date(from.getTime() - 2 * DAY) },
        ...(exceptRental ? { _id: { $ne: exceptRental } } : {})
    }).select('items.unit_id').lean();
    const busyIds = new Set(busy.flatMap((r: any) => (r.items || []).map((i: any) => String(i.unit_id))));
    return units.filter((u: any) => !busyIds.has(String(u._id)));
};

exports.getRental = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const rental = await findByKey(Rental, req.params.key, inScope(scope), 'ref');
    if (!rental) throw fail(404, 'This rental could not be found.');
    const settings = await RentalSettings.findOne({ company_id: rental.company_id }).lean();
    const unitIds = rental.items.map((i: any) => i.unit_id).filter(Boolean);
    const [units, earlier] = await Promise.all([
        RentalUnit.find({ _id: { $in: unitIds } }).select('code size place spot status condition lastScan image productName').lean(),
        Rental.find({ company_id: rental.company_id, _id: { $ne: rental._id }, ...(rental.user_id ? { user_id: rental.user_id } : { 'consumer.name': rental.consumer?.name || '-' }) }).sort({ from: -1 }).limit(8).select('ref items.productName status from until returnCheck').lean()
    ]);
    // For a request: are the sizes free on those dates?
    let check: any[] = [];
    if (rental.status === 'requested') {
        for (const it of rental.items) {
            const free = await freeUnits(rental.company_id, it.product_id, it.size, rental.from, rental.until, rental._id);
            check.push({ productName: it.productName, size: it.size, free: free.length, options: free.slice(0, 6) });
        }
    }
    const endedOnTime = earlier.filter((r: any) => r.status === 'completed' && (!r.returnCheck?.at || new Date(r.returnCheck.at).getTime() <= new Date(r.until).getTime() + DAY)).length;
    ok(res, {
        rental: decorate(rental, settings?.fees), units, earlier: earlier.map((r: any) => decorate(r)),
        earlierOnTime: endedOnTime, earlierCompleted: earlier.filter((r: any) => r.status === 'completed').length,
        check, fees: settings?.fees || {}, partners: settings?.partners || [], places: settings?.places || [], canWrite: !!scope.canWrite
    });
});

exports.consumers = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const rentals = await Rental.find(inScope(scope)).select('consumer user_id status returnCheck until depositKept').sort({ createdAt: -1 }).limit(400).lean();
    const map: any = {};
    rentals.forEach((r: any) => {
        const key = r.user_id ? String(r.user_id) : r.consumer?.name;
        if (!key) return;
        const c = map[key] = map[key] || { key, user_id: r.user_id || null, name: r.consumer?.name || '', city: r.consumer?.city || '', email: r.consumer?.email || '', rentals: 0, late: 0, kept: 0 };
        if (r.status === 'completed') { c.rentals++; if (r.returnCheck?.at && new Date(r.returnCheck.at).getTime() > new Date(r.until).getTime() + DAY) c.late++; c.kept += r.depositKept || 0; }
    });
    let list = Object.values(map);
    const q = text(req.query.q, 60);
    if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        list = list.filter((c: any) => rx.test(c.name) || rx.test(c.email) || rx.test(c.city));
        const users = await User.find({ $or: [{ email: rx }, { name: rx }, { firstName: rx }, { lastName: rx }] }).select('email name firstName lastName').limit(6).lean();
        users.forEach((u: any) => { if (!map[String(u._id)]) list.push({ key: String(u._id), user_id: u._id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.name || '', email: u.email, city: '', rentals: 0, late: 0, kept: 0 }); });
    }
    ok(res, list.slice(0, 30));
});

exports.createRental = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    needWrite(scope);
    const b = req.body || {};
    const name = text(b.consumer?.name, 80);
    if (!name) throw fail(400, 'Please choose the consumer.');
    const unitIds = (Array.isArray(b.unitIds) ? b.unitIds : []).filter(isId);
    if (!unitIds.length) throw fail(400, 'Please choose at least one piece.');
    const units = await RentalUnit.find({ _id: { $in: unitIds }, ...inScope(scope), status: { $nin: ['retired', 'repair'] } });
    if (!units.length) throw fail(404, 'These pieces could not be found.');
    const companyId = units[0].company_id;
    const from = new Date(b.from); const until = new Date(b.until);
    if (isNaN(+from) || isNaN(+until) || until <= from) throw fail(400, 'Please choose the dates.');
    for (const u of units) {
        const free = await freeUnits(companyId, u.product_id, u.size, from, until);
        if (!free.find((x: any) => String(x._id) === String(u._id))) throw fail(409, `${u.code} is not free on these dates.`, { code: 'notFree' });
    }
    const settings = await demo.getSettings(companyId);
    const days = Math.max(1, Math.round((+until - +from) / DAY));
    let price = 0; let deposit = 0;
    units.forEach((u: any) => { const p = (settings.prices || []).find((x: any) => String(x.product_id) === String(u.product_id)) || { p4: 120, p8: 170, deposit: 250 }; price += demo.rentFor(p, days); deposit += p.deposit; });
    if (b.price != null && !isNaN(Number(b.price))) price = Number(b.price);
    if (b.deposit != null && !isNaN(Number(b.deposit))) deposit = Number(b.deposit);
    let userId = isId(b.consumer?.user_id) ? b.consumer.user_id : null;
    const email = text(b.consumer?.email, 120).toLowerCase();
    if (!userId && email) { const u = await User.findOne({ email }).select('_id').lean(); if (u) userId = u._id; }
    const by = actorName(req);
    const place = text(b.pickupPlace, 80) || units[0].place;
    const rental = await Rental.create({
        ref: await demo.nextRentalRef(), company_id: companyId, user_id: userId,
        consumer: { name, city: text(b.consumer?.city, 60), email, country: text(b.consumer?.country, 60) },
        items: units.map((u: any) => ({ unit_id: u._id, code: u.code, product_id: u.product_id, productName: u.productName, image: u.image, size: u.size })),
        from, until, pickup: { how: 'boutique', place, time: text(b.time, 10) }, returnTo: text(b.returnTo, 80) || place,
        price, deposit, payment: text(b.payment, 60) || 'Card, in the boutique', status: 'approved', source: 'boutique',
        history: [{ status: 'approved', text: 'Made in the boutique', by, at: new Date() }]
    });
    await setUnits(units.map((u: any) => u._id), { status: 'reserved', rental_id: rental._id }, `Reserved for ${rental.ref}`, { by, ref: rental.ref });
    notifyUser(rental, `Rental ${rental.ref} is confirmed`, `Pick-up at ${place} on ${fmtDay(from)}.`, 'success');
    ok(res, decorate(rental, settings.fees), 201);
});

exports.rentalAction = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const rental = await findByKey(Rental, req.params.key, inScope(scope), 'ref');
    if (!rental) throw fail(404, 'This rental could not be found.');
    const b = req.body || {};
    const action = text(b.action, 30);
    const by = actorName(req);
    const now = new Date();
    const settings = await demo.getSettings(rental.company_id);
    const unitIds = () => rental.items.map((i: any) => i.unit_id).filter(Boolean);
    const msg = text(b.message, 1000);
    const log = (status: string, t: string) => rental.history.push({ status, text: t, by, at: now });

    if (action === 'approve') {
        needWrite(scope);
        if (rental.status !== 'requested') throw fail(409, 'This request has already been answered.');
        const chosen: any = b.units || {};
        for (let i = 0; i < rental.items.length; i++) {
            const it = rental.items[i];
            const free = await freeUnits(rental.company_id, it.product_id, it.size, rental.from, rental.until, rental._id);
            const wanted = chosen[i] || chosen[it.size];
            let unit = wanted ? free.find((u: any) => String(u._id) === String(wanted) || u.code === wanted) : null;
            // A free piece first, then one still in the house; a piece out at
            // the cleaning partner (in a batch) only when nothing else is left
            // (2026-12-24: an approval took a piece of a sent batch).
            if (!unit) unit = free.find((u: any) => u.status === 'available' && u.place === rental.pickup.place) || free.find((u: any) => u.status === 'available') || free.find((u: any) => !u.batch_id) || free[0];
            if (!unit) throw fail(409, `${it.productName}, ${it.size} is not free on these dates.`, { code: 'notFree' });
            it.unit_id = unit._id;
            it.code = unit.code;
        }
        rental.status = 'approved';
        if (b.from) rental.pickup.place = text(b.from, 80) || rental.pickup.place;
        log('approved', 'Request approved');
        if (msg) rental.messages.push({ text: msg, at: now });
        await rental.save();
        const reserveNow = rental.items.filter((i: any) => i.unit_id);
        for (const it of reserveNow) {
            const u = await RentalUnit.findById(it.unit_id);
            if (u && u.status === 'available') { u.status = 'reserved'; u.rental_id = rental._id; }
            if (u) { u.history.push({ text: `Reserved for ${rental.ref}`, place: u.place, by, ref: rental.ref, at: now }); await u.save(); }
        }
        notifyUser(rental, `Rental ${rental.ref} is confirmed`, msg || `Your request is approved. ${rental.pickup.how === 'courier' ? 'The courier brings it' : 'Pick-up at ' + rental.pickup.place} on ${fmtDay(rental.from)}.`, 'success');
    } else if (action === 'decline') {
        needWrite(scope);
        if (rental.status !== 'requested') throw fail(409, 'This request has already been answered.');
        rental.status = 'declined';
        rental.declineReason = text(b.reason, 200);
        log('declined', rental.declineReason || 'Declined');
        if (msg) rental.messages.push({ text: msg, at: now });
        notifyUser(rental, `Rental request ${rental.ref} declined`, msg || rental.declineReason || 'The boutique cannot rent it on these dates.', 'warning');
    } else if (action === 'prepare') {
        if (!['approved', 'ready'].includes(rental.status)) throw fail(409, 'This rental is not waiting for a handover.');
        rental.status = 'ready';
        log('ready', rental.pickup.how === 'courier' ? 'Sent by courier' : 'Prepared for pick-up');
        rental.messages.push({ text: 'Ready for pick-up', at: now });
        if (rental.pickup.how === 'courier') await setUnits(unitIds(), { status: 'on_the_way', place: 'Courier to the consumer', spot: '' }, `Sent to ${rental.consumer.name} by courier`, { by, ref: rental.ref });
        notifyUser(rental, rental.pickup.how === 'courier' ? `Rental ${rental.ref} is on the way` : `Rental ${rental.ref} is ready for pick-up`, rental.pickup.how === 'courier' ? 'The courier brings it to you. Please scan the tags when it arrives.' : `Please come to ${rental.pickup.place}.`, 'success');
    } else if (action === 'handover') {
        if (!['approved', 'ready'].includes(rental.status)) throw fail(409, 'This rental is not waiting for a handover.');
        const codes: string[] = (Array.isArray(b.codes) ? b.codes : []).map((c: any) => text(c, 40).toUpperCase());
        const need = rental.items.map((i: any) => i.code).filter(Boolean);
        const missing = codes.length ? need.filter((c: string) => !codes.includes(c.toUpperCase())) : [];
        if (missing.length) throw fail(409, `Please scan ${missing.join(', ')} too.`, { code: 'missing', missing });
        rental.status = 'active';
        rental.handover = { at: now, by, signedBy: text(b.signedBy, 80) || rental.consumer.name, photos: (Array.isArray(b.photos) ? b.photos : []).map((p: any) => text(p, 300)).slice(0, 12), condition: text(b.condition, 200) || 'Very good' };
        rental.items.forEach((it: any) => { it.conditionOut = text((b.conditions || {})[it.code], 200) || rental.handover.condition; });
        log('active', `Handed over at ${rental.pickup.place}`);
        await setUnits(unitIds(), { status: 'on_rent', place: 'With the consumer', spot: '', lastScan: { at: now, by, place: rental.pickup.place, how: text(b.how, 20) || 'Scan' } }, `Handed over to ${rental.consumer.name}`, { by, ref: rental.ref, place: rental.pickup.place, inc: { rentals: 1 } });
        notifyUser(rental, `Rental ${rental.ref} has started`, `Please bring it back by ${fmtDay(rental.until)}.`, 'success');
    } else if (action === 'extend' || action === 'decline_extend') {
        needWrite(scope);
        if (!OUT.includes(rental.status)) throw fail(409, 'Only a rental that has started can be extended.');
        if (action === 'decline_extend') {
            rental.extension.status = 'declined';
            log(rental.status, 'Extension declined');
            notifyUser(rental, `Extension of ${rental.ref} declined`, msg || 'Please bring it back on the planned day.', 'warning');
        } else {
            const days = Math.min(30, Math.max(1, Number(b.days) || rental.extension.days || 2));
            const perDay = Math.max(1, Math.round(rental.price / Math.max(1, Math.round((+rental.until - +rental.from) / DAY))));
            const extra = b.price != null ? Number(b.price) : Math.round(perDay * days * 0.6 / 5) * 5;
            rental.until = new Date(rental.until.getTime() + days * DAY);
            rental.price += extra;
            rental.extension = { days, price: extra, status: 'approved', at: now };
            log(rental.status, `Extended by ${days} days, until ${fmtDay(rental.until)}`);
            notifyUser(rental, `${rental.ref} is extended`, `The new end is ${fmtDay(rental.until)}. €${extra} is added.`, 'success');
        }
    } else if (action === 'plan_return') {
        if (!OUT.includes(rental.status)) throw fail(409, 'This rental is not with the consumer.');
        rental.status = 'return_planned';
        rental.returnPlan = { how: text(b.how, 60) || 'Boutique', day: b.day ? new Date(b.day) : rental.until, code: rental.returnPlan?.code || `${rental.ref}-R` };
        log('return_planned', `Return planned: ${rental.returnPlan.how}, ${fmtDay(rental.returnPlan.day)}`);
        if (msg) rental.messages.push({ text: msg, at: now });
        notifyUser(rental, `Return of ${rental.ref} is planned`, msg || `${rental.returnPlan.how}, ${fmtDay(rental.returnPlan.day)}.`);
    } else if (action === 'remind') {
        if (!OUT.includes(rental.status)) throw fail(409, 'This rental is not with the consumer.');
        rental.messages.push({ text: msg || 'Reminder sent', at: now });
        log(rental.status, 'Reminder sent');
        notifyUser(rental, `Please return ${rental.ref}`, msg || `Your rental ended on ${fmtDay(rental.until)}.`, 'warning');
    } else if (action === 'receive') {
        if (!OUT.includes(rental.status) && rental.status !== 'inspection') throw fail(409, 'This rental is not coming back.');
        const codes: string[] = (Array.isArray(b.codes) ? b.codes : rental.items.map((i: any) => i.code)).map((c: any) => text(c, 40).toUpperCase());
        const place = text(b.place, 80) || rental.returnTo || rental.pickup.place;
        const got: any[] = [];
        rental.items.forEach((it: any) => {
            if (codes.includes(String(it.code).toUpperCase())) {
                it.back = true;
                it.conditionBack = text((b.conditions || {})[it.code], 300) || it.conditionBack || 'Good';
                it.note = text((b.notes || {})[it.code], 300) || it.note;
                got.push(it.unit_id);
            }
        });
        if (!got.length) throw fail(400, 'None of the scanned pieces belong to this rental.', { code: 'wrong' });
        const allBack = rental.items.every((i: any) => i.back);
        if (allBack) { rental.status = 'inspection'; rental.returnCheck = { at: now, by }; }
        log(rental.status, `${got.length} of ${rental.items.length} pieces returned to ${place}`);
        await setUnits(got, { status: 'inspection', place, spot: 'Return desk', lastScan: { at: now, by, place, how: text(b.how, 20) || 'Scan' } }, 'Returned by the consumer', { by, ref: rental.ref, place });
        if (b.missingNote) notifyCompany(rental.company_id, `A piece of ${rental.ref} is missing`, text(b.missingNote, 300), { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'close') {
        if (rental.status !== 'inspection' && !OUT.includes(rental.status)) throw fail(409, 'This rental cannot be closed now.');
        const decisions: any[] = Array.isArray(b.decisions) ? b.decisions : [];
        const place = rental.returnTo || rental.pickup.place;
        for (const it of rental.items) {
            const d = decisions.find((x: any) => String(x.code).toUpperCase() === String(it.code).toUpperCase()) || {};
            const next = ['cleaning', 'repair', 'retire', 'available'].includes(d.next) ? d.next : (settings.rules?.cleanEvery === false ? 'available' : 'cleaning');
            it.next = next;
            if (d.condition) it.conditionBack = text(d.condition, 300);
            it.back = true;
            if (!it.unit_id) continue;
            const u = await RentalUnit.findById(it.unit_id);
            if (!u) continue;
            u.rental_id = null;
            u.status = next === 'retire' ? 'retired' : next === 'available' ? 'available' : next;
            if (next === 'retire') u.retired = { at: now, what: 'Retired after a return' };
            u.place = place;
            u.spot = next === 'cleaning' ? 'Cleaning rail' : next === 'available' ? (u.spot && u.spot !== 'Return desk' ? u.spot : '') : '';
            u.condition = it.conditionBack && !/^good|very good/i.test(it.conditionBack) ? it.conditionBack.slice(0, 60) : u.condition;
            u.history.push({ text: next === 'cleaning' ? 'Return checked, waiting for cleaning' : next === 'repair' ? 'Return checked, needs repair' : next === 'retire' ? 'Retired after the return' : 'Return checked, back on the rail', place, by, ref: rental.ref, at: now });
            await u.save();
        }
        rental.depositKept = Math.max(0, Math.min(rental.deposit, Number(b.kept) || 0));
        rental.keptFor = text(b.keptFor, 120);
        rental.status = 'completed';
        if (!rental.returnCheck?.at) rental.returnCheck = { at: now, by };
        log('completed', rental.depositKept ? `€${rental.depositKept} kept for ${rental.keptFor || 'damage'}, €${rental.deposit - rental.depositKept} refunded` : 'Deposit refunded');
        notifyUser(rental, `Rental ${rental.ref} is completed`, rental.depositKept ? `€${rental.deposit - rental.depositKept} of your deposit is refunded. €${rental.depositKept} is kept for ${rental.keptFor || 'damage'}.` : `Thank you. Your deposit of €${rental.deposit} is refunded.`, 'success');
    } else if (action === 'cancel') {
        needWrite(scope);
        if (!['requested', 'approved', 'ready'].includes(rental.status)) throw fail(409, 'This rental can no longer be cancelled.');
        rental.status = 'cancelled';
        log('cancelled', text(b.reason, 200) || 'Cancelled by the boutique');
        await setUnits(unitIds(), { status: 'available', rental_id: null }, `Reservation ${rental.ref} cancelled`, { by, ref: rental.ref });
        notifyUser(rental, `Rental ${rental.ref} is cancelled`, msg || 'The boutique cancelled this rental.', 'warning');
    } else {
        throw fail(400, 'Unknown action.');
    }
    await rental.save();
    ok(res, decorate(rental, settings.fees));
});

// ─────────────────────────── Cleaning and repair ───────────────────────────

const decorateBatch = (b: any) => {
    const o = typeof b.toObject === 'function' ? b.toObject() : { ...b };
    o.back = (o.items || []).filter((i: any) => i.result === 'back').length;
    o.notBack = (o.items || []).filter((i: any) => i.result === 'not_back').length;
    o.total = (o.items || []).length;
    o.late = o.status === 'sent' && o.backBy && new Date(o.backBy) < startOfDay();
    o.cost = o.total * (o.costEach || 19);
    return o;
};

exports.listBatches = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const tab = text(req.query.tab, 10) || 'todo';
    const filter: any = { ...inScope(scope), status: tab === 'done' ? 'completed' : { $in: ['to_send', 'sent'] } };
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 30));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [items, total, waiting, settingsList] = await Promise.all([
        CleaningBatch.find(filter).sort(req.query.order === 'recent' ? { updatedAt: -1, _id: -1 } : tab === 'done' ? { completedAt: -1 } : { status: -1, backBy: 1 }).skip(skip).limit(limit).lean(),
        CleaningBatch.countDocuments(filter),
        RentalUnit.find({ ...inScope(scope), status: { $in: ['cleaning', 'repair'] }, batch_id: null }).select('code productName size place image condition status').lean(),
        RentalSettings.find(inScope(scope)).select('partners places fees').lean()
    ]);
    ok(res, {
        items: items.map(decorateBatch), total, waiting,
        partners: settingsList.flatMap((s: any) => s.partners || []),
        places: settingsList.flatMap((s: any) => (s.places || []).map((p: any) => p.name)),
        canWrite: !!scope.canWrite
    });
});

exports.getBatch = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const batch = await findByKey(CleaningBatch, req.params.key, inScope(scope), 'ref');
    if (!batch) throw fail(404, 'This batch could not be found.');
    ok(res, decorateBatch(batch));
});

exports.createBatch = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const b = req.body || {};
    const filter: any = { ...inScope(scope), status: { $in: ['cleaning', 'repair'] }, batch_id: null };
    const kind = b.kind === 'repair' ? 'repair' : 'cleaning';
    if (Array.isArray(b.unitIds) && b.unitIds.length) filter._id = { $in: b.unitIds.filter(isId) };
    else if (Array.isArray(b.codes) && b.codes.length) filter.code = { $in: b.codes.map((c: any) => text(c, 40).toUpperCase()) };
    else filter.status = kind;
    const from = text(b.from, 80);
    if (from) filter.place = from;
    const units = await RentalUnit.find(filter);
    if (!units.length) throw fail(400, 'There are no pieces waiting.');
    const companyId = units[0].company_id;
    const settings = await demo.getSettings(companyId);
    const partner = text(b.partner, 120) || (settings.partners || []).find((p: any) => p.kind === kind)?.name || 'Cleaner';
    const reasons = b.reasons || {};
    const batch = await CleaningBatch.create({
        ref: await demo.nextBatchRef(kind), company_id: companyId, kind, partner, from: from || units[0].place,
        pickupAt: b.pickupAt ? new Date(b.pickupAt) : new Date(), backBy: b.backBy ? new Date(b.backBy) : new Date(Date.now() + 3 * DAY),
        note: text(b.note, 600), status: 'to_send', costEach: settings.fees?.cleaning || 19,
        items: units.map((u: any) => ({ unit_id: u._id, code: u.code, productName: u.productName, image: u.image, size: u.size, reason: text(reasons[u.code], 80) || (kind === 'repair' ? 'Repair' : 'Cleaning') }))
    });
    await RentalUnit.updateMany({ _id: { $in: units.map((u: any) => u._id) } }, { $set: { batch_id: batch._id } });
    ok(res, decorateBatch(batch), 201);
});

exports.batchAction = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const batch = await findByKey(CleaningBatch, req.params.key, inScope(scope), 'ref');
    if (!batch) throw fail(404, 'This batch could not be found.');
    const b = req.body || {};
    const action = text(b.action, 20);
    const by = actorName(req);
    const now = new Date();
    const codes: string[] = (Array.isArray(b.codes) ? b.codes : []).map((c: any) => text(c, 40).toUpperCase());
    if (action === 'send') {
        if (batch.status !== 'to_send') throw fail(409, 'This batch has already been sent.');
        const ids = batch.items.filter((i: any) => !codes.length || codes.includes(i.code)).map((i: any) => i.unit_id);
        const left = batch.items.filter((i: any) => codes.length && !codes.includes(i.code));
        batch.items = batch.items.filter((i: any) => !codes.length || codes.includes(i.code));
        if (left.length) await RentalUnit.updateMany({ _id: { $in: left.map((i: any) => i.unit_id) } }, { $set: { batch_id: null } });
        batch.status = 'sent'; batch.sentAt = now; batch.sentBy = by;
        await setUnits(ids, { status: batch.kind === 'repair' ? 'repair' : 'cleaning', place: batch.partner, spot: '' }, batch.kind === 'repair' ? 'Sent for repair' : 'Sent to the cleaner', { by, ref: batch.ref, place: batch.partner });
    } else if (action === 'scan_back') {
        if (batch.status !== 'sent') throw fail(409, 'This batch is not at the partner.');
        const wrong = codes.filter((c) => !batch.items.find((i: any) => i.code === c));
        const got: any[] = [];
        batch.items.forEach((it: any) => {
            if (codes.includes(it.code) && it.result !== 'back') {
                it.result = 'back'; it.scannedAt = now; it.scannedBy = by; it.resultNote = text((b.notes || {})[it.code], 200);
                got.push(it.unit_id);
            }
        });
        const place = text(b.place, 80) || batch.from;
        await setUnits(got, { status: 'available', place, spot: text(b.spot, 60), batch_id: null, condition: 'Very good', lastScan: { at: now, by, place, how: text(b.how, 20) || 'RFID' } }, batch.kind === 'repair' ? 'Back from repair' : 'Back from the cleaner', { by, ref: batch.ref, place });
        if (batch.items.every((i: any) => i.result === 'back')) { batch.status = 'completed'; batch.completedAt = now; }
        await batch.save();
        return ok(res, { ...decorateBatch(batch), wrong });
    } else if (action === 'not_back') {
        const it = batch.items.find((i: any) => i.code === text(b.code, 40).toUpperCase());
        if (!it) throw fail(404, 'This piece is not in the batch.');
        it.result = 'not_back';
        it.cleanerSays = text(b.reason, 200);
        it.resultNote = text(b.note, 300);
    } else if (action === 'decide') {
        const it = batch.items.find((i: any) => i.code === text(b.code, 40).toUpperCase());
        if (!it) throw fail(404, 'This piece is not in the batch.');
        const choice = text(b.choice, 20);
        it.decision = choice;
        if (choice === 'repair') await setUnits([it.unit_id], { status: 'repair', batch_id: null }, 'To the atelier for repair', { by, ref: batch.ref });
        if (choice === 'retire') {
            needWrite(scope);
            await setUnits([it.unit_id], { status: 'retired', batch_id: null, retired: { at: now, what: 'Retired after cleaning' } }, 'Retired', { by, ref: batch.ref });
            it.result = 'not_back';
        }
    } else if (action === 'complete') {
        batch.status = 'completed'; batch.completedAt = now;
        batch.items.forEach((it: any) => { if (!it.result) it.result = 'not_back'; });
        if (batch.items.some((i: any) => i.result === 'not_back')) notifyCompany(batch.company_id, `${batch.ref}: pieces not back`, `${batch.items.filter((i: any) => i.result === 'not_back').map((i: any) => i.code).join(', ')} did not come back from ${batch.partner}.`, { batchRef: batch.ref });
    } else {
        throw fail(400, 'Unknown action.');
    }
    await batch.save();
    ok(res, decorateBatch(batch));
});

// ─────────────────────────────── Stock count ───────────────────────────────

const expectedAt = async (scope: any, place: string) => RentalUnit.find({
    ...inScope(scope), place, status: { $in: ['available', 'reserved', 'inspection', 'cleaning', 'repair'] }
}).select('code productName size status spot image lastScan batch_id').lean();

exports.countExpected = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const place = text(req.query.place, 80);
    if (!place) throw fail(400, 'Please choose the place.');
    const items = await expectedAt(scope, place);
    const last = await StockCount.findOne({ ...inScope(scope), place }).sort({ createdAt: -1 }).lean();
    ok(res, { place, items, last });
});

exports.listCounts = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const items = await StockCount.find(inScope(scope)).sort({ createdAt: -1 }).limit(30).lean();
    ok(res, items);
});

exports.createCount = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const place = text(req.body?.place, 80);
    if (!place) throw fail(400, 'Please choose the place.');
    const codes: string[] = Array.from(new Set((Array.isArray(req.body?.codes) ? req.body.codes : []).map((c: any) => text(c, 40).toUpperCase()).filter(Boolean)));
    const expected = await expectedAt(scope, place);
    const exp = new Set(expected.map((u: any) => u.code));
    const others = await RentalUnit.find({ ...inScope(scope), code: { $in: codes.filter((c) => !exp.has(c)) } }).select('code productName size place status company_id').lean();
    const companyId = scope.companyId || expected[0]?.company_id || others[0]?.company_id;
    if (!companyId) throw fail(400, 'Nothing to count here.');
    const by = actorName(req);
    const doc = await StockCount.create({
        company_id: companyId, place, by, expected: expected.length,
        found: codes.filter((c) => exp.has(c)),
        missing: expected.filter((u: any) => !codes.includes(u.code)).map((u: any) => ({ code: u.code, productName: u.productName, size: u.size, lastSeen: u.lastScan?.at ? `${u.lastScan.place || place}, ${fmtDay(u.lastScan.at)}` : place })),
        notExpected: others.map((u: any) => ({ code: u.code, productName: u.productName, size: u.size, belongs: u.status === 'on_rent' ? 'On rent' : u.place }))
    });
    const now = new Date();
    await RentalUnit.updateMany({ ...inScope(scope), code: { $in: doc.found } }, { $set: { lastScan: { at: now, by, place, how: 'RFID' } } });
    ok(res, doc, 201);
});

// ───────────────────────────── Settings, stats ─────────────────────────────

exports.getSettings = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    if (!scope.companyId) {
        const list = await RentalSettings.find({}).lean();
        return ok(res, list[0] || {});
    }
    const settings = await demo.getSettings(scope.companyId);
    const products = await Product.find({ company_id: scope.companyId, is_deleted: { $ne: true } }).select('name price').lean();
    // Every product has a price line, with defaults for the new ones.
    const prices = products.map((p: any) => {
        const have = (settings.prices || []).find((x: any) => String(x.product_id) === String(p._id));
        return have ? { product_id: p._id, name: p.name, p4: have.p4, p8: have.p8, deposit: have.deposit } : { product_id: p._id, name: p.name, ...demo.pricesFor(p) };
    });
    const o = settings.toObject();
    o.prices = prices;
    o.canWrite = !!scope.canWrite;
    ok(res, o);
});

exports.saveSettings = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    needWrite(scope);
    if (!scope.companyId) throw fail(400, 'Please open the settings of one company.');
    const settings = await demo.getSettings(scope.companyId);
    const b = req.body || {};
    const num = (v: any, d: number) => (v == null || isNaN(Number(v)) ? d : Math.max(0, Number(v)));
    if (Array.isArray(b.places)) settings.places = b.places.slice(0, 20).map((p: any) => ({ name: text(p.name, 80), city: text(p.city, 60), spots: (Array.isArray(p.spots) ? p.spots : []).map((s: any) => text(s, 40)).filter(Boolean).slice(0, 60) })).filter((p: any) => p.name);
    if (Array.isArray(b.partners)) settings.partners = b.partners.slice(0, 20).map((p: any) => ({ name: text(p.name, 120), city: text(p.city, 60), kind: p.kind === 'repair' ? 'repair' : 'cleaning' })).filter((p: any) => p.name);
    if (Array.isArray(b.prices)) settings.prices = b.prices.filter((p: any) => isId(p.product_id)).map((p: any) => ({ product_id: p.product_id, name: text(p.name, 120), p4: num(p.p4, 120), p8: num(p.p8, 170), deposit: num(p.deposit, 250) }));
    if (b.fees) settings.fees = { late: num(b.fees.late, settings.fees.late), stain: num(b.fees.stain, settings.fees.stain), courier: num(b.fees.courier, settings.fees.courier), cleaning: num(b.fees.cleaning, settings.fees.cleaning) };
    if (b.rules) Object.keys(settings.rules.toObject ? settings.rules.toObject() : settings.rules).forEach((k) => { if (typeof b.rules[k] === 'boolean') settings.rules[k] = b.rules[k]; });
    if (b.messages) Object.keys(settings.messages.toObject ? settings.messages.toObject() : settings.messages).forEach((k) => { if (typeof b.messages[k] === 'boolean') settings.messages[k] = b.messages[k]; });
    await settings.save();
    ok(res, settings);
});

exports.stats = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const f = inScope(scope);
    const since = new Date(); since.setMonth(since.getMonth() - 5); since.setDate(1); since.setHours(0, 0, 0, 0);
    const [rentals, unitCount, onRent, byProduct] = await Promise.all([
        Rental.find({ ...f, status: { $in: HELD.concat(['completed']) }, from: { $gte: since } }).select('from until price items status depositKept').lean(),
        RentalUnit.countDocuments({ ...f, status: { $ne: 'retired' } }),
        RentalUnit.countDocuments({ ...f, status: 'on_rent' }),
        RentalUnit.aggregate([{ $match: { ...f, status: { $ne: 'retired' } } }, { $group: { _id: '$productName', rentals: { $sum: '$rentals' }, pieces: { $sum: 1 }, image: { $first: '$image' } } }, { $sort: { rentals: -1 } }, { $limit: 6 }])
    ]);
    const months: any[] = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
        months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString('en-GB', { month: 'short' }), rentals: 0, revenue: 0 });
    }
    rentals.forEach((r: any) => {
        const d = new Date(r.from);
        const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
        if (m) { m.rentals++; m.revenue += r.price || 0; }
    });
    const days = rentals.map((r: any) => Math.max(1, Math.round((new Date(r.until).getTime() - new Date(r.from).getTime()) / DAY)));
    ok(res, {
        months, revenue: months.reduce((n, m) => n + m.revenue, 0), rentals: rentals.length,
        utilisation: unitCount ? Math.round((100 * onRent) / unitCount) : 0,
        averageDays: days.length ? Math.round((10 * days.reduce((a: number, b: number) => a + b, 0)) / days.length) / 10 : 0,
        pieces: unitCount, onRent, top: byProduct
    });
});

// ─────────────────────────────── Consumers ───────────────────────────────

const myUser = async (req: any) => {
    const user = await User.findById(req.user.id).select('email name firstName lastName city country').lean();
    if (!user) throw fail(401, 'Please sign in again.');
    return user;
};

exports.offer = wrap(async (req: any, res: any) => {
    if (!isId(req.params.productId)) throw fail(400, 'The product is missing.');
    const product = await Product.findById(req.params.productId).select('name images sizes price company_id is_deleted brandInfo').lean();
    if (!product || product.is_deleted) throw fail(404, 'This product no longer exists.');
    await demo.ensureCompanyDemo(product.company_id);
    const settings = await demo.getSettings(product.company_id);
    const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() + 3 * DAY);
    const until = req.query.until ? new Date(String(req.query.until)) : new Date(from.getTime() + 4 * DAY);
    const units = await RentalUnit.find({ product_id: product._id, status: { $ne: 'retired' } }).select('size').lean();
    const sizes: string[] = Array.from(new Set(units.map((u: any) => u.size))).sort() as string[];
    const free: any[] = [];
    for (const s of sizes) free.push({ size: s, free: (await freeUnits(product.company_id, product._id, s, from, until)).length });
    const p = (settings.prices || []).find((x: any) => String(x.product_id) === String(product._id)) || demo.pricesFor(product);
    const days = Math.max(1, Math.round((+until - +from) / DAY));
    ok(res, {
        product: { _id: product._id, name: product.name, image: demo.firstImage(product), brand: product.brandInfo?.name || '', price: Number(product.price) || 0 },
        rentable: units.length > 0,
        sizes: free, prices: { p4: p.p4, p8: p.p8, deposit: p.deposit, forDays: demo.rentFor(p, days), days },
        places: (settings.places || []).filter((x: any) => /boutique/i.test(x.name)).map((x: any) => ({ name: x.name, city: x.city })),
        fees: settings.fees
    });
});

exports.createMine = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const b = req.body || {};
    if (!isId(b.product_id)) throw fail(400, 'The product is missing.');
    const product = await Product.findById(b.product_id).select('name images sizes price company_id is_deleted').lean();
    if (!product || product.is_deleted) throw fail(404, 'This product no longer exists.');
    await demo.ensureCompanyDemo(product.company_id);
    const from = new Date(b.from); const until = new Date(b.until);
    if (isNaN(+from) || isNaN(+until)) throw fail(400, 'Please choose the dates.');
    if (until <= from) throw fail(400, 'The last day must be after the first day.');
    if (startOfDay(from) < startOfDay()) throw fail(400, 'The first day cannot be in the past.');
    const days = Math.max(1, Math.round((+until - +from) / DAY));
    if (days > 30) throw fail(400, 'A rental can last up to 30 days.');
    const size = text(b.size, 20);
    const free = await freeUnits(product.company_id, product._id, size, from, until);
    if (!free.length) {
        const units = await RentalUnit.find({ product_id: product._id, status: { $ne: 'retired' } }).select('size').lean();
        const other: string[] = [];
        for (const s of Array.from(new Set(units.map((u: any) => u.size))) as string[]) if (s !== size && (await freeUnits(product.company_id, product._id, s, from, until)).length) other.push(s);
        throw fail(409, `${size || 'This size'} is not free on these dates.`, { code: 'notFree', otherSizes: other });
    }
    const open = await Rental.countDocuments({ user_id: user._id, status: { $in: ['requested'] } });
    if (open >= 5) throw fail(429, 'You have 5 requests waiting. Please wait for an answer first.');
    const settings = await demo.getSettings(product.company_id);
    const p = (settings.prices || []).find((x: any) => String(x.product_id) === String(product._id)) || demo.pricesFor(product);
    const how = b.pickup?.how === 'courier' ? 'courier' : 'boutique';
    const place = text(b.pickup?.place, 80) || (settings.places || [])[0]?.name || 'Milano Boutique';
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.name || '';
    const price = demo.rentFor(p, days) + (how === 'courier' ? 2 * (settings.fees?.courier || 15) : 0);
    const rental = await Rental.create({
        ref: await demo.nextRentalRef(), company_id: product.company_id, user_id: user._id,
        consumer: { name, city: text(b.city, 60) || user.city || '', email: user.email || '', country: user.country || '' },
        items: [{ product_id: product._id, productName: product.name, image: demo.firstImage(product), size: size || free[0].size }],
        from, until, pickup: { how, place, time: text(b.pickup?.time, 10), address: text(b.pickup?.address, 200) },
        returnTo: place, price, deposit: p.deposit, status: 'requested', source: 'app', message: text(b.message, 1000),
        history: [{ status: 'requested', text: 'Request sent', by: name || 'Consumer', at: new Date() }]
    });
    notifyCompany(product.company_id, `Rental request ${rental.ref}`, `${name || 'A consumer'} asks to rent ${product.name}, ${rental.items[0].size}, ${fmtDay(from)} – ${fmtDay(until)}.`, { rentalId: rental._id, ref: rental.ref });
    ok(res, decorate(rental, settings.fees), 201);
});

exports.listMine = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    await demo.ensureConsumerDemo(user);
    const items = await Rental.find({ user_id: user._id }).sort({ from: -1 }).select('-company_id').lean();
    ok(res, items.map((r: any) => decorate(r)));
});

exports.getMine = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const rental = await findByKey(Rental, req.params.key, { user_id: user._id }, 'ref');
    if (!rental) throw fail(404, 'This rental could not be found.');
    const settings = await RentalSettings.findOne({ company_id: rental.company_id }).lean();
    const units = await RentalUnit.find({ _id: { $in: rental.items.map((i: any) => i.unit_id).filter(Boolean) } }).select('code size condition').lean();
    const place = (settings?.places || []).find((p: any) => p.name === rental.pickup.place);
    // The pieces' shop prices and house (Buy this piece, C28).
    const products = await Product.find({ _id: { $in: rental.items.map((i: any) => i.product_id).filter(Boolean) } }).select('price currency brandInfo').lean();
    ok(res, {
        rental: decorate(rental, settings?.fees), units, fees: settings?.fees || { late: 25 }, place: place ? { name: place.name, city: place.city } : null,
        products: products.map((p: any) => ({ _id: p._id, price: Number(p.price) || 0, brand: p.brandInfo?.name || '' })),
        rentals: await Rental.countDocuments({ 'items.unit_id': { $in: rental.items.map((i: any) => i.unit_id).filter(Boolean) }, status: { $in: ['active', 'return_planned', 'inspection', 'completed'] } })
    });
});

exports.mineAction = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const rental = await findByKey(Rental, req.params.key, { user_id: user._id }, 'ref');
    if (!rental) throw fail(404, 'This rental could not be found.');
    const b = req.body || {};
    const action = text(b.action, 30);
    const now = new Date();
    const name = rental.consumer?.name || 'The consumer';
    const settings = await RentalSettings.findOne({ company_id: rental.company_id }).lean();
    const log = (status: string, t: string) => rental.history.push({ status, text: t, by: name, at: now });
    const unitIds = rental.items.map((i: any) => i.unit_id).filter(Boolean);
    if (action === 'cancel') {
        if (!['requested', 'approved', 'ready'].includes(rental.status)) throw fail(409, 'This rental can no longer be cancelled.');
        rental.status = 'cancelled';
        log('cancelled', 'Cancelled by the consumer');
        await setUnits(unitIds, { status: 'available', rental_id: null }, `Reservation ${rental.ref} cancelled`, { ref: rental.ref });
        notifyCompany(rental.company_id, `${rental.ref} was cancelled`, `${name} cancelled the rental of ${rental.items.map((i: any) => i.productName).join(', ')}.`, { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'extend') {
        if (!OUT.includes(rental.status)) throw fail(409, 'Only a rental that has started can be extended.');
        if (rental.extension?.status === 'asked') throw fail(409, 'You have already asked. The boutique answers soon.');
        const days = Math.min(14, Math.max(1, Number(b.days) || 2));
        const perDay = Math.max(1, Math.round(rental.price / Math.max(1, Math.round((+rental.until - +rental.from) / DAY))));
        rental.extension = { days, price: Math.round(perDay * days * 0.6 / 5) * 5, status: 'asked', at: now };
        log(rental.status, `Asked to extend by ${days} days`);
        notifyCompany(rental.company_id, `${rental.ref}: extension asked`, `${name} asks for ${days} more days.`, { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'problem') {
        const t = text(b.text, 1000);
        if (t.length < 3) throw fail(400, 'Please say what happened.');
        rental.problems.push({ text: (b.code ? `${text(b.code, 40)}: ` : '') + t, kind: text(b.kind, 40), at: now });
        log(rental.status, 'Problem reported');
        notifyCompany(rental.company_id, `${rental.ref}: problem reported`, `${name}: ${t}`, { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'plan_return') {
        if (!OUT.includes(rental.status)) throw fail(409, 'This rental is not with you.');
        const how = b.how === 'courier' ? 'Courier pick-up' : `At ${rental.returnTo || rental.pickup.place}`;
        rental.status = 'return_planned';
        rental.returnPlan = { how, day: b.day ? new Date(b.day) : rental.until, code: `${rental.ref}-R` };
        log('return_planned', `Return planned: ${how}, ${fmtDay(rental.returnPlan.day)}`);
        notifyCompany(rental.company_id, `${rental.ref}: return planned`, `${name}: ${how}, ${fmtDay(rental.returnPlan.day)}.`, { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'confirm_pickup') {
        if (!['approved', 'ready'].includes(rental.status)) throw fail(409, 'This rental is not waiting for you.');
        const codes: string[] = (Array.isArray(b.codes) ? b.codes : []).map((c: any) => text(c, 40).toUpperCase());
        const need = rental.items.map((i: any) => String(i.code).toUpperCase()).filter(Boolean);
        const missing = codes.length ? need.filter((c: string) => !codes.includes(c)) : [];
        if (missing.length) throw fail(409, 'Please scan every piece.', { code: 'missing', missing });
        rental.status = 'active';
        rental.handover = { at: now, by: rental.pickup.how === 'courier' ? 'Courier' : 'Boutique', signedBy: name, photos: [], condition: 'Very good' };
        rental.items.forEach((it: any) => { it.conditionOut = it.conditionOut || 'Very good'; });
        log('active', 'Pick-up confirmed by the consumer');
        await setUnits(unitIds, { status: 'on_rent', place: 'With the consumer', spot: '' }, `Received by ${name}`, { ref: rental.ref, inc: { rentals: 1 } });
        notifyCompany(rental.company_id, `${rental.ref} has started`, `${name} confirmed the pick-up.`, { rentalId: rental._id, ref: rental.ref });
    } else if (action === 'buy') {
        if (!OUT.includes(rental.status) && rental.status !== 'completed') throw fail(409, 'This piece cannot be bought now.');
        rental.buyAsked = now;
        log(rental.status, 'Wants to buy the piece');
        notifyCompany(rental.company_id, `${rental.ref}: ${name} wants to buy`, `${name} wants to buy ${rental.items.map((i: any) => `${i.productName} ${i.code}`).join(', ')}.`, { rentalId: rental._id, ref: rental.ref });
    } else {
        throw fail(400, 'Unknown action.');
    }
    await rental.save();
    ok(res, decorate(rental, settings?.fees));
});
