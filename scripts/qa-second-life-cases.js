/*
 * QA test cases for repair, resell and recycle (QA guide S1–S9) for the
 * test consumer chrisgroenev@gmail.com, with Vellacorte's staff
 * (test@vellacorte-demo.example / admin@vellacorte-demo.example), plus the
 * Maison Aurèle recycling bag (S7) and pre-owned dress (S8) for the admin
 * panel. Run it again at any time to put every case back to its start:
 *
 *   cd ~/apps/backend && node scripts/qa-second-life-cases.js
 *
 * S1  VL-IB-901 Ivory Wool Longline Blazer, free: Repair from the start
 * S2  VL-RJ-015 Rider Jacket, RPR-118 with a quote waiting: Decline
 * S3  VL-DJ-901 Satin-Lapel Dinner Jacket, free: Resell for credit
 * S4  VL-CG-901 Silver Lamé Corset Gown, RSL-901 offer sent: ask it back
 * S5+S6  VL-BO-018 Brogue Oxford, free: Resell as worn, then Recycle
 * S7  RB-901, an open Aurèle recycling bag with three pieces
 * S8  MA-CD-010 Bottle Green Collared Dress, bought back, To list
 * S9  VL-BJ-901 Lambskin Biker Jacket, RPR-901 still Requested
 *
 * Earlier history (finished requests, the credit and vouchers from before)
 * stays. Requests made on these pieces in testing, their credit, vouchers
 * and places in an open bag are removed.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { MongoClient, ObjectId } = require('mongodb');

const EMAIL = 'chrisgroenev@gmail.com';
const VELLACORTE = new ObjectId('6b1824423cfc7ed0345ea11a');
const AURELE = new ObjectId('6b1824423cfc7ed0345ea110');
const BOUTIQUE = 'Milano Boutique';
const DAY = 86400000;
const euro = (n) => `€${Number(n).toLocaleString('en-GB')}`;
const at = (days, hour = 10, minute = 0) => { const d = new Date(); d.setHours(hour, minute, 0, 0); return new Date(d.getTime() + days * DAY); };

// New pieces this script owns (made again on every run).
const NEW = [
    { code: 'VL-IB-901', product: 'Ivory Wool Longline Blazer', size: '40', bought: -280 },
    { code: 'VL-DJ-901', product: 'Black Satin-Lapel Dinner Jacket', size: '48', bought: -190 },
    { code: 'VL-CG-901', product: 'Silver Lamé Corset Gown', size: '40', bought: -400 },
    { code: 'VL-BJ-901', product: 'Black Lambskin Biker Jacket', size: '40', bought: -150 },
];
// Pieces from before that the cases use; their first history lines stay.
const KEEP_HISTORY = { 'VL-RJ-015': 1, 'VL-BO-018': 5 };
// Finished requests from before, left as they are.
const KEEP_REFS = ['RPR-117'];

(async () => {
    const c = await MongoClient.connect(process.env.DATABASE, { useUnifiedTopology: true });
    const db = c.db();
    const pieces = db.collection('ownedpieces');
    const requests = db.collection('circularrequests');
    const credits = db.collection('consumercredits');
    const bags = db.collection('recyclebags');
    const products = db.collection('products');
    const user = await db.collection('users').findOne({ email: EMAIL });
    if (!user) throw new Error(`${EMAIL} not found`);
    const name = user.name || 'chrisgroenev';
    const owner = { kind: 'User', id: user._id, name, city: '' };
    const contact = { name, email: EMAIL, phone: '' };
    const now = new Date();
    const blank = {
        problem: { kind: '', text: '', photos: [] }, handIn: { how: 'boutique', place: BOUTIQUE, day: at(1, 11) },
        intake: { at: null, by: '', place: '', condition: '', photos: [], note: '' },
        quote: { items: [], total: 0, readyBy: null, sentAt: null, answer: '', answeredAt: null },
        repair: { bag: '', atelier: '', sentAt: null, work: '', doneAt: null, doneBy: '', collectCode: '', collectedAt: null },
        offer: { grade: '', estimate: 0, estimateMoney: 0, final: 0, finalMoney: 0, sentAt: null, payout: '', paid: 0, paidAt: null, flaws: [] },
        recycle: { bag_id: null, bag: '', weight: 0, materials: [], voucher: '', voucherAmount: 0 },
        qrcode_id: null, message: '', reply: '', declineReason: '', demo: false, qa: true, __v: 0,
    };
    const productOf = async (company, productName) => {
        const p = await products.findOne({ company_id: company, name: productName, is_deleted: { $ne: true } });
        if (!p) throw new Error(`Product not found: ${productName}`);
        return p;
    };
    const imageOf = (p) => { const i = (p.images || [])[0]; return typeof i === 'string' ? i : (i && (i.url || i.file || i.name)) || ''; };

    // ── Clear what testing left on the case pieces ──
    await pieces.deleteMany({ code: { $in: NEW.map((n) => n.code) } });
    const kept = await pieces.find({ code: { $in: Object.keys(KEEP_HISTORY) }, company_id: VELLACORTE }).toArray();
    if (kept.length !== Object.keys(KEEP_HISTORY).length) throw new Error('VL-RJ-015 or VL-BO-018 is missing');
    const qaRefs = ['RPR-901', 'RSL-901', 'RCY-901', 'RCY-902', 'RCY-903'];
    const gone = await requests.find({
        ref: { $nin: [...KEEP_REFS, 'RPR-118'] },
        $or: [{ ref: { $in: qaRefs } }, { piece_id: { $in: kept.map((p) => p._id) } }, { code: { $in: NEW.map((n) => n.code) }, user_id: user._id }],
    }).project({ ref: 1 }).toArray();
    const goneRefs = gone.map((r) => r.ref);
    await requests.deleteMany({ _id: { $in: gone.map((r) => r._id) } });
    const cr = await credits.deleteMany({ user_id: user._id, ref: { $in: goneRefs } });
    await bags.updateMany({ status: 'open' }, { $pull: { items: { ref: { $in: goneRefs } } } });
    await bags.deleteMany({ ref: 'RB-901' });
    // Old requests from before pieces had codes (no piece) that are still
    // open would show as a second drop-off: they are cancelled.
    const legacy = await requests.find({ user_id: user._id, piece_id: null, kind: { $in: ['repair', 'resell', 'recycle'] }, status: { $in: ['new', 'accepted', 'in_progress'] } }).project({ ref: 1 }).toArray();
    if (legacy.length) {
        await requests.updateMany({ _id: { $in: legacy.map((r) => r._id) } }, { $set: { status: 'cancelled', stage: 'cancelled', updatedAt: now }, $push: { history: { stage: 'cancelled', status: 'cancelled', note: 'Cancelled for the QA test set-up', by: 'QA', at: now } } });
        console.log(`Cancelled old open requests: ${legacy.map((r) => r.ref).join(', ')}`);
    }
    if (goneRefs.length) console.log(`Removed from testing: ${goneRefs.join(', ')}${cr.deletedCount ? ` (and ${cr.deletedCount} credit/voucher)` : ''}`);

    // ── Pieces ──
    const made = {};
    for (const n of NEW) {
        const p = await productOf(VELLACORTE, n.product);
        const bought = at(n.bought, 12);
        const doc = {
            owner, listing: { price: 0, place: '', at: null, by: '', soldAt: null }, productName: p.name, image: imageOf(p), size: n.size,
            user_id: user._id, formerUsers: [], status: 'owned', boughtAt: bought, boughtFrom: BOUTIQUE, price: Number(p.price) || 0,
            ownersBefore: 0, grade: '', flaws: [], demo: true, qa: true, code: n.code, company_id: VELLACORTE, product_id: p._id,
            history: [{ text: 'Bought new', place: BOUTIQUE, by: '', ref: '', at: bought }], createdAt: now, updatedAt: now, __v: 0,
        };
        const r = await pieces.insertOne(doc);
        made[n.code] = { ...doc, _id: r.insertedId, product: p };
    }
    for (const p of kept) {
        await pieces.updateOne({ _id: p._id }, { $set: { status: 'owned', user_id: user._id, owner, history: (p.history || []).slice(0, KEEP_HISTORY[p.code]), grade: '', flaws: [] } });
    }
    const rider = kept.find((p) => p.code === 'VL-RJ-015');

    // S2: RPR-118, the quote waiting for an answer.
    await requests.updateOne({ ref: 'RPR-118' }, {
        $set: {
            stage: 'quote_sent', status: 'accepted', user_id: user._id, piece_id: rider._id, code: rider.code,
            intake: { at: at(-11, 12, 15), by: 'Staff', place: BOUTIQUE, condition: 'Very good', photos: [], note: '' },
            quote: { items: [{ text: 'New sleeve lining', price: 85 }, { text: 'Matching horn button sewn on', price: 15 }], total: 100, readyBy: at(10, 18), sentAt: at(-1, 17, 56), answer: '', answeredAt: null },
            repair: blank.repair,
            history: [
                { stage: 'requested', note: 'Request sent', by: name, status: 'new', at: at(-13, 7, 34) },
                { stage: 'received', note: `Handed in at ${BOUTIQUE}`, by: 'Staff', status: 'accepted', at: at(-11, 12, 15) },
                { stage: 'quote_sent', note: 'Quote sent: €100', by: 'Staff', status: 'accepted', at: at(-1, 17, 56) },
            ],
            updatedAt: now,
        },
    });
    await pieces.updateOne({ _id: rider._id }, { $set: { status: 'in_service' }, $push: { history: { text: 'Handed in for repair', place: BOUTIQUE, by: 'Staff', ref: 'RPR-118', at: at(-11, 12, 15) } } });

    // S4: RSL-901, the final offer sent (Very good, one flaw).
    const gown = made['VL-CG-901'];
    const retail = gown.price || 6800;
    const est = { credit: Math.round(retail * 0.40 / 10) * 10, money: Math.round(retail * 0.32 / 10) * 10 };
    await requests.insertOne({
        ...blank, ref: 'RSL-901', kind: 'resell', stage: 'offer_sent', status: 'accepted', product_id: gown.product_id, company_id: VELLACORTE,
        productName: gown.productName, user_id: user._id, contact, piece_id: gown._id, code: gown.code, size: gown.size, image: gown.image,
        problem: { kind: 'Very good', text: 'Worn to one evening, kept in its garment bag.', photos: [] },
        handIn: { how: 'boutique', place: BOUTIQUE, day: at(-3, 11) },
        intake: { at: at(-2, 11, 30), by: 'Staff', place: BOUTIQUE, condition: 'Very good', photos: [], note: '' },
        offer: { ...blank.offer, grade: 'Very good', estimate: est.credit, estimateMoney: est.money, flaws: [{ text: 'Two sequins missing at the hem', amount: 100 }], final: est.credit - 100, finalMoney: est.money - 100, sentAt: at(-1, 15) },
        history: [
            { stage: 'requested', note: 'Request sent', by: name, status: 'new', at: at(-4, 19) },
            { stage: 'received', note: `Handed in at ${BOUTIQUE}`, by: 'Staff', status: 'accepted', at: at(-2, 11, 30) },
            { stage: 'offer_sent', note: `Final offer: ${euro(est.credit - 100)} credit or ${euro(est.money - 100)}`, by: 'Staff', status: 'accepted', at: at(-1, 15) },
        ],
        createdAt: at(-4, 19), updatedAt: now,
    });
    await pieces.updateOne({ _id: gown._id }, { $set: { status: 'in_service' }, $push: { history: { text: 'Handed in to sell', place: BOUTIQUE, by: 'Staff', ref: 'RSL-901', at: at(-2, 11, 30) } } });

    // S9: RPR-901, a repair request nobody has taken in yet.
    const biker = made['VL-BJ-901'];
    await requests.insertOne({
        ...blank, ref: 'RPR-901', kind: 'repair', stage: 'requested', status: 'new', product_id: biker.product_id, company_id: VELLACORTE,
        productName: biker.productName, user_id: user._id, contact, piece_id: biker._id, code: biker.code, size: biker.size, image: biker.image,
        problem: { kind: 'Zip', text: 'The zip pull on the right pocket came off.', photos: [] }, message: 'The zip pull on the right pocket came off.',
        handIn: { how: 'boutique', place: BOUTIQUE, day: at(1, 11) },
        history: [{ stage: 'requested', note: 'Request sent', by: name, status: 'new', at: at(0, 8, 40) }],
        createdAt: at(0, 8, 40), updatedAt: now,
    });

    // ── S7: an open Aurèle recycling bag, the newest, with three pieces ──
    const bagItems = [];
    const bagReqs = [
        ['RCY-901', 'Oatmeal Brushed Wool Sweater', 'Sophie Laurent', 0.7, 'MA-WS-901'],
        ['RCY-902', 'Sand Gabardine Trench Coat', 'Lena Hoffmann', 1.2, 'MA-TC-901'],
        ['RCY-903', 'Camel Wool-Cashmere Overcoat', 'Matteo Ricci', 1.6, 'MA-CO-901'],
    ];
    const bagId = new ObjectId();
    for (const [ref, productName, who, weight, code] of bagReqs) {
        const p = await productOf(AURELE, productName);
        const materials = (p.materialSize?.materials || []).filter((m) => m && m.material).map((m) => (m.percent ? `${m.material} ${m.percent}%` : m.material));
        const r = await requests.insertOne({
            ...blank, ref, kind: 'recycle', stage: 'in_bag', status: 'in_progress', product_id: p._id, company_id: AURELE, productName: p.name,
            user_id: null, contact: { name: who, email: '', phone: '' }, piece_id: null, code, size: '', image: imageOf(p),
            handIn: { how: 'boutique', place: BOUTIQUE, day: at(-3, 11) },
            intake: { at: at(-3, 11, 20), by: 'Staff', place: BOUTIQUE, condition: 'Worn', photos: [], note: '' },
            recycle: { bag_id: bagId, bag: 'RB-901', weight, materials, voucher: '', voucherAmount: 0 },
            history: [
                { stage: 'requested', note: 'Request sent', by: who, status: 'new', at: at(-5, 18) },
                { stage: 'in_bag', note: `Handed in at ${BOUTIQUE}, in bag RB-901`, by: 'Staff', status: 'in_progress', at: at(-3, 11, 20) },
            ],
            createdAt: at(-5, 18), updatedAt: now,
        });
        bagItems.push({ request_id: r.insertedId, ref, code, productName: p.name, image: imageOf(p), weight, materials, at: at(-3, 11, 20), by: 'Staff' });
    }
    await bags.insertOne({
        _id: bagId, ref: 'RB-901', company_id: AURELE, place: BOUTIQUE, partner: 'Rifibra, Prato', partnerCity: 'Prato', capacity: 25, status: 'open',
        items: bagItems, sentAt: null, sentBy: '', receivedAt: null, certificate: { number: '', at: null, kg: 0, output: '', text: '' },
        demo: false, qa: true, createdAt: now, updatedAt: now, __v: 0,
    });

    // ── S8: the dress back in "To list" ──
    const dress = await pieces.findOne({ code: 'MA-CD-010', company_id: AURELE });
    if (dress) {
        const upto = (dress.history || []).findIndex((h) => /^Bought back by/.test(h.text || ''));
        await pieces.updateOne({ _id: dress._id }, { $set: { status: 'house', listing: { price: 0, place: '', at: null, by: '', soldAt: null }, history: (dress.history || []).slice(0, upto >= 0 ? upto + 1 : 3) } });
    }

    console.log('Ready for', EMAIL);
    console.log('  S1      VL-IB-901 Ivory Wool Longline Blazer: free, Repair');
    console.log('  S2      VL-RJ-015 Black Calf Leather Rider Jacket: RPR-118 quote €100 waiting');
    console.log('  S3      VL-DJ-901 Black Satin-Lapel Dinner Jacket: free, Resell');
    console.log(`  S4      VL-CG-901 Silver Lamé Corset Gown: RSL-901 offer ${euro(est.credit - 100)} credit / ${euro(est.money - 100)}`);
    console.log('  S5, S6  VL-BO-018 Black Calf Brogue Oxford: free, Resell as worn, then Recycle');
    console.log('  S7      RB-901 open Aurèle bag, 3 pieces (RCY-901..903)');
    console.log(`  S8      MA-CD-010 Bottle Green Collared Dress: ${dress ? 'To list' : 'NOT FOUND'}`);
    console.log('  S9      VL-BJ-901 Black Lambskin Biker Jacket: RPR-901 Requested');
    await c.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
