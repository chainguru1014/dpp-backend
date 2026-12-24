const mongoose = require('mongoose');
const Product = require('../models/productModel');
const User = require('../models/userModel');
const CircularRequest = require('../models/circularRequestModel');
const OwnedPiece = require('../models/ownedPieceModel');
const RecycleBag = require('../models/recycleBagModel');
const ConsumerCredit = require('../models/consumerCreditModel');
const AppError = require('../utils/appError');
const { resolveCompanyScope } = require('../utils/companyScope');
const { createNotification, pushServiceRequest } = require('./notificationController');
const rental = require('../utils/rentalDemo');
const sl = require('../utils/secondLifeDemo');

// Second life: repair, resell and recycle a consumer's own piece
// (Claude Design "Second life", 2026-12-21).
//   User (consumer):   /secondlife/my..., /secondlife/preowned...
//   Company/Employee:  /secondlife/summary, requests, pieces, bags, settings
// A request moves through `stage`:
//   repair:  requested → received → at_atelier → quote_sent → in_repair → ready → collected
//   resell:  requested → received → offer_sent → paid            (or → returning → returned)
//   recycle: requested → received → in_bag → sent → recycled
//   any:     declined (by the house), cancelled (by the consumer)
// Staff do the daily work; settings and declining need the company account
// or a Supervisor (scope.canWrite).

const KINDS = ['repair', 'resell', 'recycle'];
const DONE = ['collected', 'paid', 'returned', 'recycled', 'declined', 'cancelled'];
const KIND_LABEL: any = { repair: 'repair', resell: 'resale', recycle: 'recycling' };
const ok = (res: any, data: any, code = 200) => res.status(code).json({ status: 'success', data });
const fail = (code: number, message: string) => new AppError(code, 'fail', message);
const text = (v: any, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
const isId = (v: any) => mongoose.Types.ObjectId.isValid(String(v || '')) && String(v).length === 24;
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const wrap = (fn: any) => async (req: any, res: any, next: any) => {
    try { await fn(req, res, next); } catch (err) { next(err); }
};
const euro = (n: number) => `€${Number(n || 0).toLocaleString('en-GB')}`;
const fmtDay = (d: any) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/** Older requests (from the product page) have no stage: work it out. */
// Older recycle requests accepted on the product page were never put in a
// bag: they still have to be handed in.
const stageOf = (r: any) => r.stage || (r.kind === 'recycle' && ['accepted', 'in_progress'].includes(r.status) ? 'requested' : null) || ({
    new: 'requested', accepted: 'received',
    in_progress: r.kind === 'repair' ? 'in_repair' : r.kind === 'recycle' ? 'in_bag' : 'received',
    completed: r.kind === 'repair' ? 'collected' : r.kind === 'resell' ? 'paid' : 'recycled',
    declined: 'declined', cancelled: 'cancelled'
} as any)[r.status] || 'requested';
const plain = (r: any) => {
    const o = typeof r?.toObject === 'function' ? r.toObject() : { ...r };
    o.stage = stageOf(o);
    o.open = !DONE.includes(o.stage);
    return o;
};

const setStage = (doc: any, stage: string, note: string, by: string) => {
    doc.stage = stage;
    doc.status = sl.STATUS_OF[stage] || doc.status;
    doc.history.push({ stage, status: doc.status, note, by, at: new Date() });
};

const findReq = async (key: any, filter: any) => {
    const k = text(key, 60);
    const or: any[] = [{ ref: k }, { ref: k.toUpperCase() }];
    if (isId(k)) or.push({ _id: k });
    return CircularRequest.findOne({ ...filter, kind: { $in: KINDS }, $or: or });
};
const findPiece = async (key: any, filter: any) => {
    const k = text(key, 60);
    const or: any[] = [{ code: k }, { code: k.toUpperCase() }];
    if (isId(k)) or.push({ _id: k });
    return OwnedPiece.findOne({ ...filter, $or: or });
};

const tellConsumer = (doc: any, title: string, message: string, level = 'info') => {
    if (!doc.user_id) return;
    createNotification({
        audience: 'user',
        recipient: { kind: 'User', id: doc.user_id, email: doc.contact?.email || '', name: doc.contact?.name || '' },
        type: 'lifecycle_updated', level, title, message,
        data: { serviceRequestId: doc._id, ref: doc.ref, kind: doc.kind, secondLife: true, stage: doc.stage }
    });
    pushServiceRequest(doc);
};
const tellHouse = (doc: any, title: string, message: string) => {
    createNotification({
        audience: 'company', recipient: { kind: 'Company', id: doc.company_id }, type: 'system', title, message,
        data: { serviceRequestId: doc._id, ref: doc.ref, kind: doc.kind, secondLife: true, stage: doc.stage }
    });
    pushServiceRequest(doc);
};
const pieceLog = async (pieceId: any, set: any, line?: any) => {
    if (!pieceId) return;
    const update: any = { $set: set };
    if (line) update.$push = { history: { at: new Date(), ...line } };
    await OwnedPiece.updateOne({ _id: pieceId }, update);
};

// ───────────────────────────────── Consumers ─────────────────────────────────

const myUser = async (req: any) => {
    const user = await User.findById(req.user.id).select('email name firstName lastName city country').lean();
    if (!user) throw fail(401, 'Please sign in again.');
    return user;
};
const placesOf = (settings: any) => (settings?.places || []).filter((x: any) => /boutique/i.test(x.name)).map((x: any) => ({ name: x.name, city: x.city }));

/** GET /secondlife/my — My pieces: the consumer's pieces, requests, credit and vouchers. */
exports.my = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    await sl.ensureConsumerSample(user);
    await sl.ensureMyPieces(user);
    const [pieces, requests, credits] = await Promise.all([
        OwnedPiece.find({ $or: [{ user_id: user._id }, { formerUsers: user._id }] }).select('-history').sort({ boughtAt: -1 }).lean(),
        CircularRequest.find({ user_id: user._id, kind: { $in: KINDS } }).sort({ updatedAt: -1 }).limit(100).lean(),
        ConsumerCredit.find({ user_id: user._id }).sort({ createdAt: -1 }).lean()
    ]);
    const out = pieces.map((p: any) => {
        const mine = String(p.user_id || '') === String(user._id);
        const open = requests.find((r: any) => String(r.piece_id) === String(p._id) && !DONE.includes(stageOf(r)));
        return { ...p, mine, past: !mine || p.status === 'recycled', open: open ? { ref: open.ref, kind: open.kind, stage: stageOf(open) } : null };
    });
    const balance = credits.filter((c: any) => c.kind === 'credit' && !c.usedAt).reduce((n: number, c: any) => n + (c.amount || 0), 0);
    ok(res, {
        pieces: out,
        requests: requests.map(plain),
        credit: { balance, items: credits.filter((c: any) => c.kind === 'credit'), vouchers: credits.filter((c: any) => c.kind === 'voucher') }
    });
});

/** GET /secondlife/my/pieces/:key — one piece, its passport and what it is worth. */
exports.myPiece = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const piece = await findPiece(req.params.key, { $or: [{ user_id: user._id }, { formerUsers: user._id }] });
    if (!piece) throw fail(404, 'This piece could not be found.');
    const [product, requests, settings] = await Promise.all([
        Product.findById(piece.product_id).select('name price brandInfo materialSize images').lean(),
        CircularRequest.find({ piece_id: piece._id, $or: [{ user_id: user._id }, { 'contact.name': piece.owner?.name }] }).sort({ createdAt: -1 }).lean(),
        sl.settingsOf(piece.company_id)
    ]);
    const retail = Number(product?.price) || piece.price || 0;
    const grades = (settings?.secondLife?.resale?.grades || []).map((g: any) => sl.resaleFor(settings, retail, g.name));
    // A former owner sees the passport up to the day the piece left them,
    // and nothing about the next owner (GDPR, EU audit 2026-12-24).
    const pv: any = typeof (piece as any).toObject === 'function' ? (piece as any).toObject() : piece;
    if (String(pv.user_id || '') !== String(user._id)) {
        const refs = new Set(requests.filter((r: any) => String(r.user_id) === String(user._id)).map((r: any) => r.ref));
        const h: any[] = pv.history || [];
        let end = h.findIndex((x: any) => /^Bought back by /.test(x.text || '') && refs.has(x.ref));
        if (end < 0) end = h.findIndex((x: any) => /^Bought back by |^Recycled|recycled/i.test(x.text || ''));
        if (end >= 0) pv.history = h.slice(0, end + 1);
        delete pv.owner;
        delete pv.listing;
    }
    ok(res, {
        piece: pv, retail, brand: product?.brandInfo?.name || await rental.houseNameOf(piece.company_id),
        materials: sl.materialsOf(product), requests: requests.map(plain), grades,
        places: placesOf(settings),
        services: {
            repair: settings?.secondLife?.repair?.enabled !== false,
            resell: settings?.secondLife?.resale?.enabled !== false,
            recycle: settings?.secondLife?.recycle?.enabled !== false
        },
        voucher: settings?.secondLife?.recycle?.voucher ?? 50,
        courier: settings?.secondLife?.repair?.courier !== false,
        quoteWithinDays: settings?.secondLife?.repair?.quoteWithinDays ?? 2,
        mine: String(piece.user_id || '') === String(user._id)
    });
});

/** POST /secondlife/my/requests { kind, piece, problem: { kind, text, photos }, grade, handIn: { how, place, day }, message } */
exports.createMine = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const b = req.body || {};
    const kind = text(b.kind, 20);
    if (!KINDS.includes(kind)) throw fail(400, 'Please choose repair, resell or recycle.');
    const piece = await findPiece(b.piece, { user_id: user._id });
    if (!piece) throw fail(404, 'This piece could not be found in your pieces.');
    if (piece.status !== 'owned') throw fail(409, 'This piece is already with the brand.');
    const open = await CircularRequest.findOne({ piece_id: piece._id, stage: { $nin: DONE } }).select('ref').lean();
    if (open) throw fail(409, `This piece already has an open request (${open.ref}).`);
    const settings = await sl.settingsOf(piece.company_id);
    const product = await Product.findById(piece.product_id).select('price materialSize').lean();
    const name = sl.fullName(user);
    const how = ['boutique', 'courier', 'post'].includes(b.handIn?.how) ? b.handIn.how : 'boutique';
    const place = text(b.handIn?.place, 80) || placesOf(settings)[0]?.name || 'Milano Boutique';
    const day = b.handIn?.day ? new Date(b.handIn.day) : null;
    const problemText = text(b.problem?.text, 1500);
    if (kind === 'repair' && problemText.length < 3 && !text(b.problem?.kind, 60)) throw fail(400, 'Please say what needs repairing.');
    const doc: any = {
        ref: await sl.nextRef(kind), kind, product_id: piece.product_id, company_id: piece.company_id, productName: piece.productName,
        piece_id: piece._id, code: piece.code, size: piece.size, image: piece.image, user_id: user._id,
        contact: { name, email: user.email || '', phone: '' }, message: text(b.message, 1500) || problemText,
        problem: { kind: text(b.problem?.kind, 60), text: problemText, photos: (Array.isArray(b.problem?.photos) ? b.problem.photos : []).slice(0, 6).map((x: any) => text(x, 300)) },
        handIn: { how, place, day: day && !isNaN(+day) ? day : null },
        stage: 'requested', status: 'new',
        history: [{ stage: 'requested', status: 'new', note: 'Request sent', by: name, at: new Date() }]
    };
    if (kind === 'resell') {
        const grade = text(b.grade, 30) || 'Very good';
        const est = sl.resaleFor(settings, Number(product?.price) || piece.price, grade);
        if (!est.accepted) throw fail(400, 'Worn pieces cannot be sold back. You can recycle it instead.');
        doc.offer = { grade, estimate: est.credit, estimateMoney: est.money };
        doc.problem.kind = grade;
    }
    if (kind === 'recycle') doc.recycle = { materials: sl.materialsOf(product), voucherAmount: settings?.secondLife?.recycle?.voucher ?? 50 };
    const created = await CircularRequest.create(doc);
    tellHouse(created, `${created.ref}: ${KIND_LABEL[kind]} request`, `${name} wants ${kind === 'repair' ? 'a repair of' : kind === 'resell' ? 'to sell back' : 'to recycle'} ${piece.productName} ${piece.code}. ${how === 'boutique' ? `Hand-in at ${place}${day ? ` on ${fmtDay(day)}` : ''}.` : how === 'courier' ? 'Courier pick-up.' : 'Sent by post.'}`);
    ok(res, plain(created), 201);
});

/** GET /secondlife/my/requests/:key */
exports.myRequest = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const doc = await findReq(req.params.key, { user_id: user._id });
    if (!doc) throw fail(404, 'This request could not be found.');
    const [piece, product, settings, bag] = await Promise.all([
        doc.piece_id ? OwnedPiece.findById(doc.piece_id).lean() : null,
        Product.findById(doc.product_id).select('name price brandInfo materialSize').lean(),
        sl.settingsOf(doc.company_id),
        doc.recycle?.bag_id ? RecycleBag.findById(doc.recycle.bag_id).select('ref status partner partnerCity sentAt certificate').lean() : null
    ]);
    const place = (settings?.places || []).find((p: any) => p.name === doc.handIn?.place);
    ok(res, {
        request: plain(doc), piece, retail: Number(product?.price) || piece?.price || 0, brand: product?.brandInfo?.name || '',
        materials: sl.materialsOf(product), place: place ? { name: place.name, city: place.city } : null, bag,
        partner: settings?.secondLife?.recycle?.partner || '', partnerCity: settings?.secondLife?.recycle?.partnerCity || ''
    });
});

/** PUT /secondlife/my/requests/:key { action: cancel | accept_quote | decline_quote | accept_offer | get_back, payout } */
exports.myAction = wrap(async (req: any, res: any) => {
    const user = await myUser(req);
    const doc = await findReq(req.params.key, { user_id: user._id });
    if (!doc) throw fail(404, 'This request could not be found.');
    const action = text(req.body?.action, 30);
    const stage = stageOf(doc);
    const name = doc.contact?.name || sl.fullName(user) || 'The consumer';
    const house = await rental.houseNameOf(doc.company_id);
    if (action === 'cancel') {
        if (stage !== 'requested') throw fail(409, 'This request can no longer be cancelled.');
        setStage(doc, 'cancelled', 'Cancelled', name);
        tellHouse(doc, `${doc.ref} was cancelled`, `${name} cancelled the ${KIND_LABEL[doc.kind]} request for ${doc.productName}.`);
    } else if (action === 'accept_quote' || action === 'decline_quote') {
        if (doc.kind !== 'repair' || stage !== 'quote_sent') throw fail(409, 'There is no quote to answer.');
        doc.quote.answer = action === 'accept_quote' ? 'accepted' : 'declined';
        doc.quote.answeredAt = new Date();
        if (action === 'accept_quote') {
            setStage(doc, 'in_repair', `Quote accepted: ${euro(doc.quote.total)}`, name);
            tellHouse(doc, `${doc.ref}: quote accepted`, `${name} accepted the repair quote of ${euro(doc.quote.total)} for ${doc.productName}.`);
        } else {
            setStage(doc, 'ready', 'Quote declined: the piece comes back as it is', name);
            doc.repair.collectCode = doc.repair.collectCode || sl.collectCode();
            tellHouse(doc, `${doc.ref}: quote declined`, `${name} declined the repair quote for ${doc.productName}. Please get the piece back from the atelier for collection.`);
        }
    } else if (action === 'accept_offer') {
        if (doc.kind !== 'resell' || stage !== 'offer_sent') throw fail(409, 'There is no offer to answer.');
        const payout = req.body?.payout === 'money' ? 'money' : 'credit';
        const paid = payout === 'credit' ? doc.offer.final : doc.offer.finalMoney;
        doc.offer.payout = payout; doc.offer.paid = paid; doc.offer.paidAt = new Date();
        setStage(doc, 'paid', `Offer accepted: ${euro(paid)} as ${payout === 'credit' ? 'store credit' : 'money'}`, name);
        if (payout === 'credit') {
            await ConsumerCredit.create({ user_id: user._id, company_id: doc.company_id, house, kind: 'credit', amount: paid, ref: doc.ref, text: `For ${doc.productName}` });
        }
        await OwnedPiece.updateOne({ _id: doc.piece_id }, {
            $set: { status: 'house', owner: { kind: 'Company', id: doc.company_id, name: house }, user_id: null, grade: doc.offer.grade, flaws: (doc.offer.flaws || []).map((f: any) => f.text) },
            $addToSet: { formerUsers: user._id }, $inc: { ownersBefore: 1 },
            $push: { history: { text: `Bought back by ${house}`, place: doc.intake?.place || '', ref: doc.ref, at: new Date() } }
        });
        tellHouse(doc, `${doc.ref}: offer accepted`, `${name} accepted ${euro(paid)} for ${doc.productName}. The piece is ready to list as pre-owned.`);
    } else if (action === 'get_back') {
        if (doc.kind !== 'resell' || stage !== 'offer_sent') throw fail(409, 'This piece cannot be asked back now.');
        setStage(doc, 'returning', 'Asked to get the piece back', name);
        tellHouse(doc, `${doc.ref}: piece asked back`, `${name} does not accept the offer for ${doc.productName} and would like the piece back.`);
    } else {
        throw fail(400, 'Unknown action.');
    }
    await doc.save();
    ok(res, plain(doc));
});

/** GET /secondlife/preowned — pieces listed as pre-owned (all houses). */
exports.preownedList = wrap(async (req: any, res: any) => {
    const items = await OwnedPiece.find({ status: 'listed' }).select('-history').sort({ 'listing.at': -1 }).limit(60).lean();
    ok(res, items);
});

/** GET /secondlife/preowned/:key — a pre-owned piece with its passport (C57). */
exports.preownedOne = wrap(async (req: any, res: any) => {
    const piece = await findPiece(req.params.key, { status: { $in: ['listed', 'sold'] } });
    if (!piece) throw fail(404, 'This piece could not be found.');
    const product = await Product.findById(piece.product_id).select('name price brandInfo materialSize description').lean();
    ok(res, {
        piece: { ...piece.toObject(), owner: undefined, user_id: undefined, formerUsers: undefined },
        retail: Number(product?.price) || piece.price || 0, brand: product?.brandInfo?.name || await rental.houseNameOf(piece.company_id),
        materials: sl.materialsOf(product), description: product?.description || ''
    });
});

// ───────────────────────────── Houses and staff ─────────────────────────────

const scopeOf = async (req: any) => {
    const scope = await resolveCompanyScope(req);
    if (!scope.allowed) throw fail(403, 'You do not have access to second life.');
    if (scope.companyId) scope.companyId = await rental.demoHouseFor(scope.companyId);
    if (scope.companyId) await sl.ensureHouse(scope.companyId);
    else if (rental.isDemoOn()) {
        const Brand = require('../models/brandModel');
        const brand = await Brand.findOne({ name: /vellacorte/i }).select('company_id').lean();
        if (brand?.company_id) await sl.ensureHouse(brand.company_id);
    }
    return scope;
};
const inScope = (scope: any) => (scope.companyId ? { company_id: scope.companyId } : {});
const needWrite = (scope: any) => { if (!scope.canWrite) throw fail(403, 'Only a Supervisor can do this.'); };
const actorName = (req: any) => text(req.user?.name, 80) || (req.user?.actorKind === 'Company' ? 'Boutique' : 'Staff');
const houseOf = async (scope: any) => scope.companyId || (await CircularRequest.findOne({ kind: { $in: KINDS } }).select('company_id').lean())?.company_id;

/** GET /secondlife/summary — counts for the staff hub (S89) and admin Home. */
exports.summary = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const f = { ...inScope(scope), kind: { $in: KINDS } };
    const [byStage, house, listed, bag] = await Promise.all([
        CircularRequest.aggregate([{ $match: { ...f, stage: { $ne: '' } } }, { $group: { _id: { kind: '$kind', stage: '$stage' }, n: { $sum: 1 } } }]),
        OwnedPiece.countDocuments({ ...inScope(scope), status: 'house' }),
        OwnedPiece.countDocuments({ ...inScope(scope), status: 'listed' }),
        RecycleBag.findOne({ ...inScope(scope), status: 'open' }).sort({ createdAt: -1 }).lean()
    ]);
    const n = (kind: string, stages: string[]) => byStage.filter((x: any) => x._id.kind === kind && stages.includes(x._id.stage)).reduce((s: number, x: any) => s + x.n, 0);
    const all = (stages: string[]) => KINDS.reduce((s, k) => s + n(k, stages), 0);
    ok(res, {
        dropOffs: all(['requested']),
        repairs: n('repair', ['received', 'at_atelier', 'quote_sent', 'in_repair', 'ready']),
        toSend: n('repair', ['received']),
        toQuote: n('repair', ['at_atelier']),
        quoteWaiting: n('repair', ['quote_sent']),
        inRepair: n('repair', ['in_repair']),
        ready: n('repair', ['ready']),
        toCheck: n('resell', ['received']),
        offersWaiting: n('resell', ['offer_sent']),
        toGiveBack: n('resell', ['returning']),
        preOwned: { toList: house, listed },
        recycle: { requested: n('recycle', ['requested']), inBag: n('recycle', ['in_bag']), sent: n('recycle', ['sent']) },
        bag: bag ? { ref: bag.ref, pieces: bag.items.length, capacity: bag.capacity, kg: Math.round(bag.items.reduce((s: number, i: any) => s + (i.weight || 0), 0) * 10) / 10, partner: bag.partner } : null,
        canWrite: !!scope.canWrite
    });
});

/** GET /secondlife/requests?kind=&stage=&q=&open= */
exports.listRequests = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const base: any = { ...inScope(scope), kind: { $in: KINDS } };
    const kind = text(req.query.kind, 20);
    if (KINDS.includes(kind)) base.kind = kind;
    const query: any = { ...base };
    const stage = text(req.query.stage, 200);
    if (stage && stage !== 'all') {
        const list = stage.split(',').map((s) => s.trim()).filter(Boolean);
        query.$or = [{ stage: { $in: list } }];
        // Older requests without a stage, by their status.
        const statuses = Array.from(new Set(list.map((s) => sl.STATUS_OF[s]).filter(Boolean)));
        if (statuses.length) query.$or.push({ stage: { $in: ['', null] }, status: { $in: statuses } });
        if (list.includes('requested')) query.$or.push({ stage: { $in: ['', null] }, kind: 'recycle', status: { $in: ['accepted', 'in_progress'] } });
    } else if (req.query.open === 'true') {
        query.$or = [{ stage: { $nin: [...DONE, '', null] } }, { stage: { $in: ['', null] }, status: { $in: ['new', 'accepted', 'in_progress'] } }];
    }
    const q = text(req.query.q, 80);
    if (q) {
        const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        query.$and = [{ $or: [{ ref: rx }, { code: rx }, { productName: rx }, { 'contact.name': rx }] }];
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 40));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [docs, total, grouped] = await Promise.all([
        CircularRequest.find(query).sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit).populate({ path: 'company_id', select: 'name' }).lean(),
        CircularRequest.countDocuments(query),
        CircularRequest.aggregate([{ $match: base }, { $group: { _id: { kind: '$kind', stage: '$stage', status: '$status' }, n: { $sum: 1 } } }])
    ]);
    const counts: any = { repair: {}, resell: {}, recycle: {} };
    grouped.forEach((g: any) => {
        const st = stageOf({ kind: g._id.kind, stage: g._id.stage, status: g._id.status });
        counts[g._id.kind][st] = (counts[g._id.kind][st] || 0) + g.n;
    });
    ok(res, { items: docs.map((d: any) => ({ ...plain(d), house: d.company_id?.name || '', company_id: d.company_id?._id || d.company_id })), total, counts, canWrite: !!scope.canWrite });
});

/** GET /secondlife/requests/:key — one request with its piece and the house's prices. */
exports.getRequest = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const doc = await findReq(req.params.key, inScope(scope));
    if (!doc) throw fail(404, 'This request could not be found.');
    const [piece, product, settings, bag, earlier] = await Promise.all([
        doc.piece_id ? OwnedPiece.findById(doc.piece_id).lean() : null,
        Product.findById(doc.product_id).select('name price brandInfo materialSize images').lean(),
        sl.settingsOf(doc.company_id),
        doc.recycle?.bag_id ? RecycleBag.findById(doc.recycle.bag_id).select('ref status items.ref').lean() : null,
        doc.piece_id ? CircularRequest.countDocuments({ piece_id: doc.piece_id, _id: { $ne: doc._id } }) : 0
    ]);
    const retail = Number(product?.price) || piece?.price || 0;
    ok(res, {
        request: plain(doc), piece, retail, materials: sl.materialsOf(product), bag, earlier,
        grades: (settings?.secondLife?.resale?.grades || []).map((g: any) => sl.resaleFor(settings, retail, g.name)),
        flawDeduction: settings?.secondLife?.resale?.flawDeduction ?? 100,
        atelier: settings?.secondLife?.repair?.atelier || '',
        places: (settings?.places || []).map((p: any) => p.name),
        canWrite: !!scope.canWrite
    });
});

/** POST /secondlife/resolve { value } — the piece behind a scanned label, its owner and open request (S92). */
exports.resolve = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const raw = text(req.body?.value, 300).toUpperCase();
    if (!raw) throw fail(400, 'Please scan the label.');
    const m = raw.match(/[A-Z]{2,3}-[A-Z]{2,3}-\d{2,4}/);
    const keys = [raw, m ? m[0] : '', raw.split(/[/?#=]/).filter(Boolean).pop() || ''].filter(Boolean);
    const piece = await OwnedPiece.findOne({ ...inScope(scope), code: { $in: keys } }).lean();
    if (!piece) return ok(res, { piece: null, genuine: false, request: null });
    const open = await CircularRequest.find({ piece_id: piece._id, stage: { $nin: DONE } }).sort({ createdAt: -1 }).lean();
    const wanted = text(req.body?.request, 60).toUpperCase();
    const request = open.find((r: any) => !wanted || r.ref === wanted) || null;
    ok(res, {
        piece, genuine: true,
        owner: piece.owner?.name || '',
        request: request ? plain(request) : null,
        inRequest: !!request && (!wanted || request.ref === wanted),
        ownerMatches: !!request && (request.user_id ? String(request.user_id) === String(piece.user_id) : request.contact?.name === piece.owner?.name)
    });
});

/**
 * PUT /secondlife/requests/:key { action, ... }
 *   receive        { place, condition, photos, note, weight }   → received (recycle: into the open bag)
 *   send_atelier   { bag }                                        → at_atelier
 *   quote          { items: [{ text, price }], readyBy }          → quote_sent
 *   repair_done    { work, place }                                → ready
 *   collect        { code }                                       → collected
 *   offer          { grade, flaws: [text] }                       → offer_sent
 *   give_back                                                     → returned
 *   decline        { reason }                                     → declined (Supervisor)
 */
exports.requestAction = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const doc = await findReq(req.params.key, inScope(scope));
    if (!doc) throw fail(404, 'This request could not be found.');
    const b = req.body || {};
    const action = text(b.action, 30);
    const by = actorName(req);
    const stage = stageOf(doc);
    const settings = await sl.settingsOf(doc.company_id);
    const house = await rental.houseNameOf(doc.company_id);
    const S = settings?.secondLife || {};
    const msgOn = (k: string) => S.messages?.[k] !== false;
    const need = (kinds: string[], stages: string[]) => {
        if (!kinds.includes(doc.kind) || !stages.includes(stage)) throw fail(409, 'This step does not fit the request any more. Please reload it.');
    };
    if (!doc.stage) doc.stage = stage;

    if (action === 'receive') {
        need(KINDS, ['requested']);
        const place = text(b.place, 80) || doc.handIn?.place || 'Milano Boutique';
        doc.intake = { at: new Date(), by, place, condition: text(b.condition, 80), photos: (Array.isArray(b.photos) ? b.photos : []).slice(0, 8).map((x: any) => text(x, 300)), note: text(b.note, 500) };
        if (doc.kind === 'recycle') {
            const weight = Math.max(0.1, Math.min(20, num(b.weight) || 1));
            let bag = await RecycleBag.findOne({ company_id: doc.company_id, status: 'open', place }).sort({ createdAt: -1 });
            if (bag && bag.items.length >= bag.capacity) bag = null;
            if (!bag) bag = await RecycleBag.create({ ref: await sl.nextBagRef(), company_id: doc.company_id, place, partner: S.recycle?.partner || 'Rifibra, Prato', partnerCity: S.recycle?.partnerCity || 'Prato', capacity: S.recycle?.bagSize || 25 });
            const materials = (Array.isArray(b.materials) && b.materials.length ? b.materials.map((x: any) => text(x, 60)) : doc.recycle?.materials) || [];
            bag.items.push({ request_id: doc._id, ref: doc.ref, code: doc.code, productName: doc.productName, image: doc.image, weight, materials, at: new Date(), by });
            await bag.save();
            // The voucher: up to `perYear` a year for each consumer.
            const amount = S.recycle?.voucher ?? 50;
            let voucher = '';
            if (doc.user_id && amount > 0) {
                const year = new Date(new Date().getFullYear(), 0, 1);
                const had = await ConsumerCredit.countDocuments({ user_id: doc.user_id, company_id: doc.company_id, kind: 'voucher', createdAt: { $gte: year } });
                if (had < (S.recycle?.perYear ?? 3)) {
                    voucher = await sl.nextVoucher(amount);
                    await ConsumerCredit.create({ user_id: doc.user_id, company_id: doc.company_id, house, kind: 'voucher', amount, code: voucher, ref: doc.ref, text: `For recycling ${doc.productName}`, expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000) });
                }
            }
            doc.recycle = { ...(doc.recycle?.toObject?.() || doc.recycle || {}), bag_id: bag._id, bag: bag.ref, weight, materials, voucher, voucherAmount: voucher ? amount : 0 };
            setStage(doc, 'in_bag', `Handed in at ${place}, in bag ${bag.ref}`, by);
            await pieceLog(doc.piece_id, { status: 'recycled' }, { text: 'Handed in to recycle', place, by, ref: doc.ref });
            if (msgOn('voucher')) tellConsumer(doc, voucher ? `Your ${euro(amount)} voucher is ready` : 'Thank you for recycling', voucher
                ? `Thank you for recycling ${doc.productName}. Your voucher ${voucher} is in My pieces.`
                : `Thank you for recycling ${doc.productName}. It goes to ${S.recycle?.partner || 'our recycling partner'} with the next bag.`, 'success');
        } else {
            setStage(doc, 'received', `Handed in at ${place}`, by);
            await pieceLog(doc.piece_id, { status: 'in_service' }, { text: doc.kind === 'repair' ? 'Handed in for repair' : 'Handed in to sell', place, by, ref: doc.ref });
            tellConsumer(doc, `${doc.ref}: we have your piece`, `${doc.productName} was handed in at ${place}. ${doc.kind === 'repair' ? 'The atelier will send you a quote.' : 'We will send you the final offer after our check.'}`);
        }
    } else if (action === 'send_atelier') {
        need(['repair'], ['received']);
        const atelier = S.repair?.atelier || `${house} Atelier`;
        doc.repair = { ...(doc.repair?.toObject?.() || {}), bag: text(b.bag, 30) || await rental.nextBatchRef('repair'), atelier, sentAt: new Date() };
        setStage(doc, 'at_atelier', `Sent to ${atelier} (${doc.repair.bag})`, by);
        await pieceLog(doc.piece_id, {}, { text: 'Sent to the atelier', place: atelier, by, ref: doc.ref });
    } else if (action === 'quote') {
        // Prices are a Supervisor's decision (client 2026-12-23).
        needWrite(scope);
        need(['repair'], ['received', 'at_atelier']);
        const items = (Array.isArray(b.items) ? b.items : []).slice(0, 10).map((i: any) => ({ text: text(i.text, 120), price: Math.max(0, num(i.price)) })).filter((i: any) => i.text);
        if (!items.length) throw fail(400, 'Please add what will be repaired and its price.');
        const readyBy = b.readyBy ? new Date(b.readyBy) : new Date(Date.now() + (S.repair?.readyDays ?? 10) * 24 * 3600 * 1000);
        doc.quote = { items, total: items.reduce((n: number, i: any) => n + i.price, 0), readyBy, sentAt: new Date(), answer: '', answeredAt: null };
        setStage(doc, 'quote_sent', `Quote sent: ${euro(doc.quote.total)}`, by);
        if (msgOn('quote')) tellConsumer(doc, 'Your repair quote is ready', `${doc.productName}: ${items.map((i: any) => i.text).join(', ')}, ${euro(doc.quote.total)}. Ready by ${fmtDay(readyBy)}. Please accept or decline it in the app.`);
    } else if (action === 'repair_done') {
        need(['repair'], ['in_repair', 'at_atelier', 'received']);
        const place = text(b.place, 80) || doc.handIn?.place || doc.intake?.place || 'Milano Boutique';
        const work = text(b.work, 300) || (doc.quote?.items || []).map((i: any) => i.text).join(', ') || 'Repaired';
        doc.repair = { ...(doc.repair?.toObject?.() || {}), work, doneAt: new Date(), doneBy: by, collectCode: doc.repair?.collectCode || sl.collectCode() };
        setStage(doc, 'ready', `Repaired, ready to collect at ${place}`, by);
        if (b.passport !== false) await pieceLog(doc.piece_id, {}, { text: `Repaired: ${work}`, place: doc.repair.atelier || place, by, ref: doc.ref });
        if (msgOn('ready')) tellConsumer(doc, 'Your piece is ready to collect', `${doc.productName} is ready at ${place}. Show your collection code ${doc.repair.collectCode} in the app.`, 'success');
    } else if (action === 'collect') {
        need(['repair'], ['ready']);
        const code = text(b.code, 10);
        if (code && doc.repair?.collectCode && code !== doc.repair.collectCode) throw fail(400, 'This collection code does not match. Please check it with the consumer.');
        doc.repair.collectedAt = new Date();
        setStage(doc, 'collected', 'Collected', by);
        await pieceLog(doc.piece_id, { status: 'owned' }, { text: 'Collected after repair', place: doc.intake?.place || doc.handIn?.place || '', by, ref: doc.ref });
        tellConsumer(doc, 'Thank you for collecting your piece', `${doc.productName} is back with you. The repair is in its passport.`, 'success');
    } else if (action === 'offer') {
        need(['resell'], ['received', 'requested']);
        const product = await Product.findById(doc.product_id).select('price').lean();
        const grade = text(b.grade, 30) || doc.offer?.grade || 'Very good';
        const est = sl.resaleFor(settings, Number(product?.price) || 0, grade);
        if (!est.accepted) throw fail(400, 'This condition cannot be bought back. Please give the piece back or suggest recycling.');
        const ded = S.resale?.flawDeduction ?? 100;
        const flaws = (Array.isArray(b.flaws) ? b.flaws : []).slice(0, 6).map((t: any) => ({ text: text(t?.text ?? t, 120), amount: ded })).filter((f: any) => f.text);
        const minus = flaws.reduce((n: number, f: any) => n + f.amount, 0);
        if (stage === 'requested') doc.intake = { at: new Date(), by, place: text(b.place, 80) || doc.handIn?.place || '', condition: grade, photos: [], note: '' };
        doc.offer = { ...(doc.offer?.toObject?.() || {}), grade, flaws, final: Math.max(0, est.credit - minus), finalMoney: Math.max(0, est.money - minus), sentAt: new Date() };
        setStage(doc, 'offer_sent', `Final offer: ${euro(doc.offer.final)} credit or ${euro(doc.offer.finalMoney)}`, by);
        if (msgOn('offer')) tellConsumer(doc, 'Your final offer is ready', `${doc.productName}: ${euro(doc.offer.final)} as store credit or ${euro(doc.offer.finalMoney)} as money. Please answer in the app.`);
    } else if (action === 'give_back') {
        // Also straight from the first check at the counter, before any
        // offer (client 2026-12-24, S4: "This step does not fit").
        need(['resell'], ['requested', 'returning', 'received', 'offer_sent']);
        if (stage === 'requested') doc.intake = { at: new Date(), by, place: text(b.place, 80) || doc.handIn?.place || '', condition: text(b.condition, 80), photos: [], note: text(b.note, 500) };
        setStage(doc, 'returned', 'Given back to the consumer', by);
        await pieceLog(doc.piece_id, { status: 'owned' }, { text: 'Given back to the owner', place: doc.intake?.place || '', by, ref: doc.ref });
        tellConsumer(doc, `${doc.ref}: your piece is back`, `${doc.productName} was given back to you.`);
    } else if (action === 'decline') {
        needWrite(scope);
        if (DONE.includes(stage)) throw fail(409, 'This request is already finished.');
        doc.declineReason = text(b.reason, 500);
        setStage(doc, 'declined', doc.declineReason || 'Declined', by);
        await pieceLog(doc.piece_id, { status: 'owned' }, null);
        tellConsumer(doc, `Your ${KIND_LABEL[doc.kind]} request was declined`, `${doc.productName} (${doc.ref}).${doc.declineReason ? ` ${doc.declineReason}` : ''}`, 'warning');
    } else {
        throw fail(400, 'Unknown action.');
    }
    await doc.save();
    ok(res, plain(doc));
});

// ─────────────────────────────── Pre-owned ───────────────────────────────

/** GET /secondlife/pieces?status=house|listed|sold */
exports.listPieces = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const status = text(req.query.status, 60) || 'house,listed';
    const filter: any = { ...inScope(scope), status: { $in: status.split(',') } };
    const [items, counts] = await Promise.all([
        OwnedPiece.find(filter).select('-history').sort({ updatedAt: -1 }).limit(200).lean(),
        OwnedPiece.aggregate([{ $match: { ...inScope(scope), status: { $in: ['house', 'listed', 'sold'] } } }, { $group: { _id: '$status', n: { $sum: 1 } } }])
    ]);
    const products = await Product.find({ _id: { $in: Array.from(new Set(items.map((i: any) => String(i.product_id)))) } }).select('price').lean();
    // A super admin sees every house: read each piece's own house settings.
    const houses: string[] = Array.from(new Set<string>(items.map((i: any) => String(i.company_id || scope.companyId || '')).filter(Boolean)));
    const settingsBy: any = {};
    await Promise.all(houses.map(async (h) => { settingsBy[h] = await sl.settingsOf(h); }));
    const c: any = {};
    counts.forEach((x: any) => { c[x._id] = x.n; });
    ok(res, {
        items: items.map((i: any) => {
            const retail = Number(products.find((p: any) => String(p._id) === String(i.product_id))?.price) || i.price || 0;
            const settings = settingsBy[String(i.company_id || scope.companyId || '')];
            return { ...i, retail, suggested: settings ? sl.resaleFor(settings, retail, i.grade || 'Very good').listing : 0 };
        }),
        counts: c, canWrite: !!scope.canWrite
    });
});

/** GET /secondlife/pieces/:key — any piece of the house, with its passport and requests. */
exports.getPiece = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const piece = await findPiece(req.params.key, inScope(scope));
    if (!piece) throw fail(404, 'This piece could not be found.');
    const [product, requests, settings] = await Promise.all([
        Product.findById(piece.product_id).select('price materialSize').lean(),
        CircularRequest.find({ piece_id: piece._id }).sort({ createdAt: -1 }).lean(),
        sl.settingsOf(piece.company_id)
    ]);
    const retail = Number(product?.price) || piece.price || 0;
    ok(res, {
        piece, retail, materials: sl.materialsOf(product), requests: requests.map(plain),
        suggested: sl.resaleFor(settings, retail, piece.grade || 'Very good').listing,
        places: (settings?.places || []).filter((x: any) => /boutique/i.test(x.name)).map((p: any) => p.name),
        canWrite: !!scope.canWrite
    });
});

/** PUT /secondlife/pieces/:key { action: list | unlist | sold, price, place } */
exports.pieceAction = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const piece = await findPiece(req.params.key, inScope(scope));
    if (!piece) throw fail(404, 'This piece could not be found.');
    const action = text(req.body?.action, 20);
    const by = actorName(req);
    if (action === 'list') {
        // Setting the price: a Supervisor (client 2026-12-23); any staff may mark it sold.
        needWrite(scope);
        if (!['house', 'listed'].includes(piece.status)) throw fail(409, 'Only pieces bought back can be listed.');
        const price = Math.round(num(req.body.price));
        if (price <= 0) throw fail(400, 'Please enter the price.');
        const place = text(req.body.place, 80) || piece.listing?.place || 'Milano Boutique';
        piece.listing = { ...(piece.listing?.toObject?.() || {}), price, place, at: new Date(), by };
        if (piece.status !== 'listed') piece.history.push({ text: 'Listed as pre-owned', place, by, at: new Date() });
        piece.status = 'listed';
    } else if (action === 'unlist') {
        if (piece.status !== 'listed') throw fail(409, 'This piece is not listed.');
        piece.status = 'house';
        piece.history.push({ text: 'Taken out of the pre-owned shop', place: piece.listing?.place || '', by, at: new Date() });
    } else if (action === 'sold') {
        if (piece.status !== 'listed') throw fail(409, 'Only listed pieces can be sold.');
        piece.status = 'sold';
        piece.listing.soldAt = new Date();
        piece.history.push({ text: 'Sold as pre-owned', place: piece.listing?.place || '', by, at: new Date() });
    } else {
        throw fail(400, 'Unknown action.');
    }
    await piece.save();
    ok(res, piece);
});

// ─────────────────────────────── Recycling ───────────────────────────────

/** GET /secondlife/bags — recycling bags, the open one first, with the year's figures (A80). */
exports.listBags = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const bags = await RecycleBag.find(inScope(scope)).sort({ status: 1, createdAt: -1 }).limit(60).lean();
    const order: any = { open: 0, sent: 1, received: 2, certified: 3 };
    if (req.query.order === 'recent') bags.sort((a: any, b: any) => +new Date(b.updatedAt || b.createdAt) - +new Date(a.updatedAt || a.createdAt));
    else bags.sort((a: any, b: any) => (order[a.status] - order[b.status]) || (+new Date(b.createdAt) - +new Date(a.createdAt)));
    const year = new Date(new Date().getFullYear(), 0, 1);
    const kgOf = (b: any) => b.items.reduce((s: number, i: any) => s + (i.weight || 0), 0);
    const materials: any = {};
    const places: any = {};
    bags.forEach((b: any) => {
        if (new Date(b.createdAt) < year) return;
        places[b.place] = places[b.place] || { place: b.place, pieces: 0, kg: 0 };
        b.items.forEach((i: any) => {
            places[b.place].pieces += 1; places[b.place].kg += i.weight || 0;
            const list = (i.materials || []).length ? i.materials : ['Other 100%'];
            list.forEach((m: string) => {
                const mm = String(m).match(/^(.*?)\s*(\d+)%$/);
                const name = mm ? mm[1] : m;
                const pc = mm ? Number(mm[2]) / 100 : 1 / list.length;
                materials[name] = (materials[name] || 0) + (i.weight || 0) * pc;
            });
        });
    });
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const settings = scope.companyId ? await sl.settingsOf(scope.companyId) : null;
    ok(res, {
        bags: bags.map((b: any) => ({ ...b, kg: r1(kgOf(b)), pieces: b.items.length, items: undefined })),
        year: {
            pieces: Object.values(places).reduce((s: number, p: any) => s + p.pieces, 0),
            kg: r1(Object.values(places).reduce((s: number, p: any) => s + p.kg, 0)),
            places: Object.values(places).map((p: any) => ({ ...p, kg: r1(p.kg) })),
            materials: Object.entries(materials).map(([name, kg]: any) => ({ name, kg: r1(kg) })).sort((a: any, b: any) => b.kg - a.kg)
        },
        partner: settings?.secondLife?.recycle?.partner || bags[0]?.partner || '',
        partnerCity: settings?.secondLife?.recycle?.partnerCity || bags[0]?.partnerCity || '',
        canWrite: !!scope.canWrite
    });
});

exports.getBag = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const k = text(req.params.key, 40);
    const bag = await RecycleBag.findOne({ ...inScope(scope), $or: [{ ref: k.toUpperCase() }, ...(isId(k) ? [{ _id: k }] : [])] }).lean();
    if (!bag) throw fail(404, 'This bag could not be found.');
    ok(res, { ...bag, kg: Math.round(bag.items.reduce((s: number, i: any) => s + (i.weight || 0), 0) * 10) / 10 });
});

/** PUT /secondlife/bags/:key { action: send | received | certify, output } */
exports.bagAction = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const k = text(req.params.key, 40);
    const bag = await RecycleBag.findOne({ ...inScope(scope), $or: [{ ref: k.toUpperCase() }, ...(isId(k) ? [{ _id: k }] : [])] });
    if (!bag) throw fail(404, 'This bag could not be found.');
    const action = text(req.body?.action, 20);
    const by = actorName(req);
    const ids = bag.items.map((i: any) => i.request_id).filter(Boolean);
    const step = async (stage: string, note: string) => {
        const docs = await CircularRequest.find({ _id: { $in: ids } });
        for (const d of docs) {
            if (DONE.includes(stageOf(d))) continue;
            setStage(d, stage, note, by);
            await d.save();
        }
        return docs;
    };
    if (action === 'send') {
        if (bag.status !== 'open') throw fail(409, 'This bag was already sent.');
        if (!bag.items.length) throw fail(400, 'This bag is empty.');
        bag.status = 'sent'; bag.sentAt = new Date(); bag.sentBy = by;
        await step('sent', `Sent to ${bag.partner}`);
    } else if (action === 'received') {
        if (bag.status !== 'sent') throw fail(409, 'This bag has not been sent.');
        bag.status = 'received'; bag.receivedAt = new Date();
    } else if (action === 'certify') {
        if (!['sent', 'received'].includes(bag.status)) throw fail(409, 'This bag has not been sent.');
        const kg = Math.round(bag.items.reduce((s: number, i: any) => s + (i.weight || 0), 0) * 10) / 10;
        const output = text(req.body?.output, 120) || 'Recycled wool yarn';
        bag.status = 'certified';
        bag.receivedAt = bag.receivedAt || new Date();
        // "Recycled wool yarn" reads "made into wool yarn", not "recycled into recycled …".
        const made = output.toLowerCase().replace(/^recycled\s+/, '');
        bag.certificate = { number: await sl.nextCertificate(), at: new Date(), kg, output, text: `${kg} kg made into ${made} in ${bag.partnerCity || bag.partner}.` };
        const docs = await step('recycled', `Made into ${made}`);
        for (const d of docs) {
            await pieceLog(d.piece_id, { status: 'recycled' }, { text: `Recycled into ${made}`, place: bag.partner, by: bag.partner, ref: bag.ref });
            tellConsumer(d, 'Your piece was recycled', `${d.productName} was made into ${made} by ${bag.partner}. Thank you.`, 'success');
        }
    } else {
        throw fail(400, 'Unknown action.');
    }
    await bag.save();
    ok(res, bag);
});

// ─────────────────────────────── Settings ───────────────────────────────

exports.getSettings = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    const companyId = await houseOf(scope);
    if (!companyId) throw fail(404, 'There is no company to set up yet.');
    const settings = await sl.settingsOf(companyId);
    ok(res, { secondLife: settings.secondLife, places: (settings.places || []).map((p: any) => p.name), canWrite: !!scope.canWrite });
});

exports.saveSettings = wrap(async (req: any, res: any) => {
    const scope = await scopeOf(req);
    needWrite(scope);
    const companyId = await houseOf(scope);
    if (!companyId) throw fail(404, 'There is no company to set up yet.');
    const settings = await sl.settingsOf(companyId);
    const b = req.body?.secondLife || {};
    const bool = (v: any, d: boolean) => (typeof v === 'boolean' ? v : d);
    const cur = settings.secondLife || {};
    if (b.repair) {
        settings.set('secondLife.repair', {
            enabled: bool(b.repair.enabled, cur.repair?.enabled ?? true),
            atelier: text(b.repair.atelier, 120) || cur.repair?.atelier || '',
            quoteWithinDays: Math.max(1, Math.min(30, num(b.repair.quoteWithinDays) || cur.repair?.quoteWithinDays || 2)),
            readyDays: Math.max(1, Math.min(90, num(b.repair.readyDays) || cur.repair?.readyDays || 10)),
            courier: bool(b.repair.courier, cur.repair?.courier ?? true)
        });
    }
    if (b.resale) {
        const grades = Array.isArray(b.resale.grades) ? b.resale.grades.slice(0, 6).map((g: any) => ({
            name: text(g.name, 30), credit: Math.max(0, Math.min(100, num(g.credit))), money: Math.max(0, Math.min(100, num(g.money))), listing: Math.max(0, Math.min(150, num(g.listing)))
        })).filter((g: any) => g.name) : cur.resale?.grades;
        settings.set('secondLife.resale', {
            enabled: bool(b.resale.enabled, cur.resale?.enabled ?? true), grades,
            flawDeduction: Math.max(0, Math.min(5000, num(b.resale.flawDeduction ?? cur.resale?.flawDeduction ?? 100)))
        });
    }
    if (b.recycle) {
        settings.set('secondLife.recycle', {
            enabled: bool(b.recycle.enabled, cur.recycle?.enabled ?? true),
            voucher: Math.max(0, Math.min(1000, num(b.recycle.voucher ?? cur.recycle?.voucher ?? 50))),
            perYear: Math.max(0, Math.min(50, num(b.recycle.perYear ?? cur.recycle?.perYear ?? 3))),
            partner: text(b.recycle.partner, 120) || cur.recycle?.partner || '',
            partnerCity: text(b.recycle.partnerCity, 60) || cur.recycle?.partnerCity || '',
            bagSize: Math.max(1, Math.min(200, num(b.recycle.bagSize) || cur.recycle?.bagSize || 25))
        });
    }
    if (b.messages) {
        settings.set('secondLife.messages', {
            quote: bool(b.messages.quote, true), offer: bool(b.messages.offer, true), ready: bool(b.messages.ready, true), voucher: bool(b.messages.voucher, true)
        });
    }
    await settings.save();
    ok(res, { secondLife: settings.secondLife, places: (settings.places || []).map((p: any) => p.name), canWrite: true });
});
