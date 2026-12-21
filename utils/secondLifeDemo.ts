const Product = require('../models/productModel');
const Brand = require('../models/brandModel');
const User = require('../models/userModel');
const RentalSettings = require('../models/rentalSettingsModel');
const CircularRequest = require('../models/circularRequestModel');
const OwnedPiece = require('../models/ownedPieceModel');
const RecycleBag = require('../models/recycleBagModel');
const ConsumerCredit = require('../models/consumerCreditModel');
const ProductHolding = require('../models/productHoldingModel');
const { getNextSequence } = require('../models/counterModel');
const rental = require('./rentalDemo');

// Second life (repair, resell, recycle): references, prices and sample data.
// Sample data only in the pre-release test mode (PREVIEW_AUTO_LOGIN=on), each
// record marked `demo: true`, all in the EU — like utils/rentalDemo.

const DAY = 24 * 3600 * 1000;
const PREVIEW_CONSUMER_EMAIL = () => String(process.env.PREVIEW_CONSUMER_EMAIL || 'chrisgroenev@gmail.com').toLowerCase();
const at = (dayOffset: number, hour = 10, minute = 0) => {
    const d = new Date();
    d.setHours(hour, minute, 0, 0);
    return new Date(d.getTime() + dayOffset * DAY);
};

const nextRef = async (kind: string) => {
    if (kind === 'repair') return `RPR-${100 + await getNextSequence('sl:rpr')}`;
    if (kind === 'resell') return `RSL-${String(15 + await getNextSequence('sl:rsl')).padStart(3, '0')}`;
    return `RCY-${String(await getNextSequence('sl:rcy')).padStart(3, '0')}`;
};
const nextBagRef = async () => `RB-${String(4 + await getNextSequence('sl:rb')).padStart(3, '0')}`;
const nextVoucher = async (amount: number) => `VCR-${amount}-${3000 + await getNextSequence('sl:voucher')}`;
const nextCertificate = async () => `RF-${new Date().getFullYear()}-${String(400 + await getNextSequence('sl:cert')).padStart(4, '0')}`;
const collectCode = () => String(Math.floor(1000 + Math.random() * 9000));

const settingsOf = async (companyId: any) => {
    const s = await rental.getSettings(companyId);
    const house = await rental.houseNameOf(companyId);
    const sl = s?.secondLife || {};
    // Older settings documents have no grades yet.
    if (!sl.resale?.grades?.length && s) {
        s.set('secondLife.resale.grades', [
            { name: 'Like new', credit: 45, money: 36, listing: 65 },
            { name: 'Very good', credit: 40, money: 32, listing: 60 },
            { name: 'Good', credit: 30, money: 24, listing: 45 }
        ]);
        await s.save();
    }
    if (s && !s.secondLife?.repair?.atelier) {
        s.set('secondLife.repair.atelier', `${house} Atelier, Milano`);
        await s.save();
    }
    return s;
};

const round10 = (n: number) => Math.round(n / 10) * 10;
/** What the house pays for a piece in this condition (credit and money) and asks for it as pre-owned. */
const resaleFor = (settings: any, retail: number, grade: string) => {
    const grades = settings?.secondLife?.resale?.grades || [];
    const g = grades.find((x: any) => x.name === grade);
    const price = retail || 3200;
    if (!g) return { grade, credit: 0, money: 0, listing: 0, accepted: false };
    return { grade: g.name, credit: round10(price * g.credit / 100), money: round10(price * g.money / 100), listing: round10(price * g.listing / 100), accepted: true };
};

const materialsOf = (product: any) => (product?.materialSize?.materials || [])
    .filter((m: any) => m?.material)
    .map((m: any) => (m.percent ? `${m.material} ${m.percent}%` : m.material));

const fullName = (u: any) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.name || '';

const newPiece = async (companyId: any, house: string, p: any, size: string, extra: any) => {
    const code = await rental.nextUnitCode(rental.housePrefix(house), rental.pieceCode(p.name));
    return OwnedPiece.create({
        code, company_id: companyId, product_id: p._id, productName: p.name, image: rental.firstImage(p), size,
        price: Number(p.price) || 0, ...extra
    });
};

/**
 * A consumer's pieces from the ownership ledger: each unit of a product they
 * hold gets a piece in My pieces (with its own code), once.
 */
const ensureMyPieces = async (user: any) => {
    const holdings = await ProductHolding.find({ 'owner.kind': 'User', 'owner.id': user._id, quantity: { $gt: 0 } }).lean();
    for (const h of holdings.slice(0, 30)) {
        const have = await OwnedPiece.countDocuments({ product_id: h.product_id, $or: [{ user_id: user._id }, { formerUsers: user._id }] });
        const want = Math.min(5, Number(h.quantity) || 0);
        if (have >= want) continue;
        const p = await Product.findById(h.product_id).select('name images sizes price company_id is_deleted').lean();
        if (!p || p.is_deleted || !p.company_id) continue;
        const house = await rental.houseNameOf(p.company_id);
        for (let i = have; i < want; i++) {
            await newPiece(p.company_id, house, p, rental.sizesOf(p)[0] || '', {
                owner: { kind: 'User', id: user._id, name: fullName(user), city: user.city || '' }, user_id: user._id,
                boughtAt: h.createdAt || new Date(), boughtFrom: house,
                history: [{ text: 'Bought new', place: house, at: h.createdAt || new Date() }]
            });
        }
    }
};

const houseProducts = async (companyId: any) => (await Product.find({ company_id: companyId, is_deleted: { $ne: true } })
    .select('name images sizes price materialSize').sort({ createdAt: -1 }).limit(16).lean())
    .filter((p: any) => rental.firstImage(p));

const CONSUMERS: any[] = [
    ['Sophie Laurent', 'Paris'], ['Lena Hoffmann', 'München'], ['Anna de Vries', 'Amsterdam'], ['Marie Dubois', 'Paris'],
    ['Lukas Braun', 'München'], ['Freja Nielsen', 'København'], ['Jonas Keller', 'Wien'], ['Elena Rossi', 'Milano'],
    ['Clara Fischer', 'Berlin'], ['Matteo Ricci', 'Torino']
];

const placeFor = (city: string) => (city === 'Paris' ? 'Paris Boutique' : 'Milano Boutique');
// Sample repairs that fit the piece: shoes are resoled, bags get new
// stitching, clothes a new zip, seam or buttons.
const isShoe = (name: string) => /oxford|brogue|loafer|boot|shoe|sneaker|derby|pump|sandal|mule/i.test(name || '');
const isBag = (name: string) => /bag|tote|clutch|wallet|purse/i.test(name || '');
const fitRepair = (name: string, o: any) => {
    if (isShoe(name)) return { ...o, problem: 'Other', problemText: 'The leather sole is worn through at the front.', items: [{ text: 'New leather sole, hand-stitched', price: o.items?.[0]?.price || 90 }] };
    if (isBag(name)) return { ...o, problem: 'Seam', problemText: 'The stitching of the handle has come loose.', items: [{ text: 'Handle re-stitched by hand', price: o.items?.[0]?.price || 90 }] };
    return o;
};

/** Repair, resale and recycling requests in every state, once per house. */
const ensureHouse = async (companyId: any) => {
    if (!companyId || !rental.isDemoOn()) return;
    await rental.ensureCompanyDemo(companyId);
    const settings = await settingsOf(companyId);
    if (!settings || settings.secondLifeSeeded) return;
    const claimed = await RentalSettings.findOneAndUpdate({ _id: settings._id, secondLifeSeeded: { $ne: true } }, { $set: { secondLifeSeeded: true } });
    if (!claimed) return;
    if (await OwnedPiece.countDocuments({ company_id: companyId, demo: true })) return;
    const products = await houseProducts(companyId);
    if (!products.length) return;
    const house = await rental.houseNameOf(companyId);
    const atelier = settings.secondLife?.repair?.atelier || `${house} Atelier, Milano`;
    const sl = settings.secondLife || {};

    const make = async (ci: number, pi: number, kind: string, stage: string, o0: any = {}) => {
        const [name, city] = CONSUMERS[ci % CONSUMERS.length];
        const p = products[pi % products.length];
        const o = kind === 'repair' ? fitRepair(p.name, o0) : o0;
        const place = o.place || placeFor(city);
        const bought = at(-(200 + ci * 17), 12);
        const pieceStatus = ['requested', 'cancelled', 'declined', 'collected', 'returned'].includes(stage) ? 'owned'
            : stage === 'paid' ? (o.pieceStatus || 'house') : stage === 'recycled' || stage === 'in_bag' || stage === 'sent' ? 'recycled' : 'in_service';
        const piece = await newPiece(companyId, house, p, rental.sizesOf(p)[ci % rental.sizesOf(p).length], {
            owner: pieceStatus === 'house' || pieceStatus === 'listed' || pieceStatus === 'sold' ? { kind: 'Company', id: companyId, name: house } : { kind: 'Consumer', name, city },
            status: pieceStatus, boughtAt: bought, boughtFrom: `${house} ${place.split(' ')[0]}`,
            ownersBefore: ['house', 'listed', 'sold'].includes(pieceStatus) ? 1 : 0,
            history: [{ text: 'Made in Milano', place: `${house} Atelier`, at: at(-(260 + ci * 17), 10) }, { text: 'Bought new', place, at: bought }],
            demo: true
        });
        const ref = await nextRef(kind);
        const received = o.received ?? -3;
        const history: any[] = [{ stage: 'requested', status: 'new', note: 'Request sent', by: name, at: at(received - 2, 18, 10) }];
        const doc: any = {
            ref, kind, product_id: p._id, company_id: companyId, productName: p.name, piece_id: piece._id, code: piece.code,
            size: piece.size, image: piece.image, contact: { name, email: '', phone: '' }, message: o.message || '',
            problem: { kind: o.problem || '', text: o.problemText || '', photos: [] },
            handIn: { how: o.how || 'boutique', place, day: at(o.handInDay ?? (received), 11) }, demo: true
        };
        if (stage !== 'requested') {
            doc.intake = { at: at(received, 11, 20), by: 'C. Conti', place, condition: o.condition || 'Very good', photos: [], note: '' };
            history.push({ stage: 'received', status: 'accepted', note: `Handed in at ${place}`, by: 'C. Conti', at: doc.intake.at });
            piece.history.push({ text: kind === 'repair' ? 'Handed in for repair' : kind === 'resell' ? 'Handed in to sell' : 'Handed in to recycle', place, ref, at: doc.intake.at });
        }
        if (kind === 'repair') {
            const items = o.items || [{ text: 'New zip, hand-sewn', price: 90 }];
            if (['at_atelier', 'quote_sent', 'in_repair', 'ready', 'collected'].includes(stage)) {
                doc.repair = { bag: o.bag || 'RP-043', atelier, sentAt: at(received + 1, 15) };
                history.push({ stage: 'at_atelier', status: 'in_progress', note: `Sent to ${atelier}`, by: 'C. Conti', at: at(received + 1, 15) });
            }
            if (['quote_sent', 'in_repair', 'ready', 'collected'].includes(stage)) {
                doc.quote = { items, total: items.reduce((n: number, i: any) => n + i.price, 0), readyBy: at(received + 10, 18), sentAt: at(received + 2, 10) };
                history.push({ stage: 'quote_sent', status: 'accepted', note: `Quote sent: €${doc.quote.total}`, by: 'Atelier', at: doc.quote.sentAt });
            }
            if (['in_repair', 'ready', 'collected'].includes(stage)) {
                doc.quote.answer = 'accepted'; doc.quote.answeredAt = at(received + 2, 19);
                history.push({ stage: 'in_repair', status: 'in_progress', note: 'Quote accepted', by: name, at: doc.quote.answeredAt });
            }
            if (['ready', 'collected'].includes(stage)) {
                Object.assign(doc.repair, { work: items.map((i: any) => i.text).join(', '), doneAt: at(received + 6, 16), doneBy: 'Atelier', collectCode: collectCode() });
                history.push({ stage: 'ready', status: 'in_progress', note: `Ready to collect at ${place}`, by: 'C. Conti', at: doc.repair.doneAt });
                piece.history.push({ text: `Repaired: ${doc.repair.work}`, place: atelier, ref, at: doc.repair.doneAt });
            }
            if (stage === 'collected') {
                doc.repair.collectedAt = at(received + 8, 12);
                history.push({ stage: 'collected', status: 'completed', note: 'Collected', by: 'C. Conti', at: doc.repair.collectedAt });
                piece.history.push({ text: 'Collected after repair', place, ref, at: doc.repair.collectedAt });
            }
        }
        if (kind === 'resell') {
            const retail = Number(p.price) || 3200;
            const est = resaleFor(settings, retail, o.grade || 'Very good');
            doc.offer = { grade: o.grade || 'Very good', estimate: est.credit, estimateMoney: est.money, flaws: [], final: 0, finalMoney: 0 };
            if (['offer_sent', 'paid', 'returning', 'returned'].includes(stage)) {
                const flaws = o.flaws || [];
                const minus = flaws.length * (sl.resale?.flawDeduction ?? 100);
                Object.assign(doc.offer, { flaws: flaws.map((t: string) => ({ text: t, amount: sl.resale?.flawDeduction ?? 100 })), final: est.credit - minus, finalMoney: est.money - minus, sentAt: at(received, 15) });
                history.push({ stage: 'offer_sent', status: 'accepted', note: `Final offer: €${doc.offer.final}`, by: 'C. Conti', at: doc.offer.sentAt });
            }
            if (stage === 'paid') {
                const payout = o.payout || 'credit';
                Object.assign(doc.offer, { payout, paid: payout === 'credit' ? doc.offer.final : doc.offer.finalMoney, paidAt: at(received + 1, 10) });
                history.push({ stage: 'paid', status: 'completed', note: `Paid €${doc.offer.paid} as ${payout === 'credit' ? 'store credit' : 'money'}`, by: house, at: doc.offer.paidAt });
                piece.grade = doc.offer.grade;
                piece.flaws = (o.flaws || []);
                piece.history.push({ text: `Bought back by ${house}`, place, ref, at: doc.offer.paidAt });
                if (piece.status === 'listed' || piece.status === 'sold') {
                    piece.listing = { price: est.listing, place, at: at(received + 2, 11), by: 'C. Conti', soldAt: piece.status === 'sold' ? at(received + 5, 16) : null };
                    piece.history.push({ text: 'Listed as pre-owned', place, at: piece.listing.at });
                    if (piece.status === 'sold') piece.history.push({ text: 'Sold as pre-owned', place, at: piece.listing.soldAt });
                }
            }
        }
        if (kind === 'recycle') {
            doc.recycle = { weight: o.weight || 1.1, materials: materialsOf(p), voucher: o.voucher || '', voucherAmount: sl.recycle?.voucher ?? 50, bag: '' };
        }
        doc.stage = stage;
        doc.status = STATUS_OF[stage] || 'new';
        doc.history = history;
        doc.createdAt = at(received - 2, 18, 10);
        const created = await CircularRequest.create(doc);
        await piece.save();
        return created;
    };

    // Drop-offs: requests whose piece is still on its way.
    await make(0, 1, 'repair', 'requested', { problem: 'Seam', problemText: 'The side seam opened at the hem.', received: 1, handInDay: 1 });
    await make(6, 2, 'recycle', 'requested', { how: 'post', place: 'Milano Boutique', received: 2, handInDay: 2, message: 'Sent by post from Wien.' });
    // Repairs in every stage.
    await make(1, 0, 'repair', 'received', { problem: 'Zip', problemText: 'The zip does not close.', received: 0 });
    await make(2, 3, 'repair', 'at_atelier', { problem: 'Lining', problemText: 'The lining is torn at the pocket.', received: -4, bag: 'RP-043' });
    await make(3, 1, 'repair', 'in_repair', { problem: 'Button', problemText: 'Two buttons are missing.', received: -6, items: [{ text: 'Two horn buttons, sewn by hand', price: 40 }] });
    await make(4, 2, 'repair', 'in_repair', { problem: 'Hem', problemText: 'Please shorten the trousers by 2 cm.', received: -5, items: [{ text: 'Shorten the hem by 2 cm', price: 60 }] });
    await make(7, 0, 'repair', 'ready', { problem: 'Zip', problemText: 'The zip broke.', received: -9 });
    await make(5, 3, 'repair', 'collected', { problem: 'Seam', problemText: 'The back seam opened.', received: -20, items: [{ text: 'Back seam, sewn by hand', price: 70 }] });
    // Resale.
    await make(1, 2, 'resell', 'offer_sent', { grade: 'Very good', flaws: ['Small mark on the lining'], received: -1 });
    await make(3, 0, 'resell', 'received', { grade: 'Like new', received: 0 });
    await make(2, 1, 'resell', 'paid', { grade: 'Like new', pieceStatus: 'listed', received: -8 });
    await make(4, 3, 'resell', 'paid', { grade: 'Very good', pieceStatus: 'house', payout: 'money', received: -2 });
    await make(0, 2, 'resell', 'paid', { grade: 'Good', pieceStatus: 'sold', received: -25 });
    // Recycling: an open bag at Milano and a bag already recycled.
    const partner = sl.recycle?.partner || 'Rifibra, Prato';
    const partnerCity = sl.recycle?.partnerCity || 'Prato';
    const bag = async (status: string, n: number, sent: number | null, ci0: number) => {
        const docs: any[] = [];
        for (let i = 0; i < n; i++) {
            const stage = status === 'certified' ? 'recycled' : status === 'open' ? 'in_bag' : 'sent';
            docs.push(await make(ci0 + i, i + 1, 'recycle', stage, { received: (sent ?? 0) - 3 - (i % 4), weight: [1.1, 0.8, 1.4, 0.6, 0.9, 1.2, 0.7][i % 7], voucher: await nextVoucher(sl.recycle?.voucher ?? 50) }));
        }
        const ref = await nextBagRef();
        const kg = Math.round(docs.reduce((n: number, d: any) => n + (d.recycle.weight || 0), 0) * 10) / 10;
        const b = await RecycleBag.create({
            ref, company_id: companyId, place: 'Milano Boutique', partner, partnerCity, capacity: sl.recycle?.bagSize || 25, status,
            items: docs.map((d: any, i: number) => ({ request_id: d._id, ref: d.ref, code: d.code, productName: d.productName, image: d.image, weight: d.recycle.weight, materials: d.recycle.materials, at: at((sent ?? 0) - 3 - (i % 4), 12), by: 'C. Conti' })),
            sentAt: sent == null ? null : at(sent, 15), sentBy: sent == null ? '' : 'C. Conti',
            receivedAt: status === 'certified' ? at((sent || 0) + 2, 10) : null,
            certificate: status === 'certified' ? { number: await nextCertificate(), at: at((sent || 0) + 9, 10), kg, output: 'Recycled wool yarn', text: `${kg} kg made into recycled yarn in ${partnerCity}.` } : undefined,
            demo: true
        });
        for (const d of docs) {
            d.recycle.bag_id = b._id; d.recycle.bag = ref;
            d.history.push({ stage: 'in_bag', status: 'in_progress', note: `In bag ${ref}`, by: 'C. Conti', at: d.intake.at });
            if (status !== 'open') d.history.push({ stage: 'sent', status: 'in_progress', note: `Sent to ${partner}`, by: 'C. Conti', at: b.sentAt });
            if (status === 'certified') d.history.push({ stage: 'recycled', status: 'completed', note: 'Made into recycled yarn', by: partner, at: b.certificate.at });
            await d.save();
        }
    };
    await bag('certified', 7, -21, 2);
    await bag('open', 6, null, 5);

    const user = await User.findOne({ email: PREVIEW_CONSUMER_EMAIL() });
    if (user) await ensureConsumerSample(user, companyId);
};

/** The test consumer's pieces and requests (design C70: three pieces, one recycled). */
const ensureConsumerSample = async (user: any, companyId?: any) => {
    if (!rental.isDemoOn() || !user) return;
    if (String(user.email || '').toLowerCase() !== PREVIEW_CONSUMER_EMAIL()) return;
    if (await OwnedPiece.countDocuments({ $or: [{ user_id: user._id }, { formerUsers: user._id }], demo: true })) return;
    if (!companyId) {
        const brand = await Brand.findOne({ name: /vellacorte/i }).select('company_id').lean();
        companyId = brand?.company_id;
        if (!companyId) return;
        await ensureHouse(companyId);
        if (await OwnedPiece.countDocuments({ $or: [{ user_id: user._id }, { formerUsers: user._id }], demo: true })) return;
    }
    const products = await houseProducts(companyId);
    if (products.length < 2) return;
    const settings = await settingsOf(companyId);
    const house = await rental.houseNameOf(companyId);
    const name = fullName(user) || 'Giulia Romano';
    const owner = { kind: 'User', id: user._id, name, city: user.city || 'Milano' };
    const mk = (pi: number, extra: any) => {
        const p = products[pi % products.length];
        const bought = extra.boughtAt || at(-300, 12);
        return newPiece(companyId, house, p, rental.sizesOf(p)[1 % rental.sizesOf(p).length], {
            owner, user_id: user._id, boughtAt: bought, boughtFrom: `${house} Milano`,
            history: [{ text: 'Made in Milano', place: `${house} Atelier`, at: new Date(bought.getTime() - 60 * DAY) }, { text: extra.boughtText || 'Bought new', place: 'Milano Boutique', at: bought }],
            demo: true, ...extra.piece
        });
    };
    await mk(3, { boughtAt: at(-1, 15), boughtText: 'Bought after renting it' });
    // The repair: a piece that is not shoes or a bag when there is one.
    const repairIndex = Math.max(0, products.findIndex((p: any, i: number) => i !== 3 && i !== 2 && i !== 1 && !isShoe(p.name) && !isBag(p.name)));
    const gown = await mk(repairIndex, { boughtAt: at(-420, 12), piece: { status: 'in_service' } });
    const jacket = await mk(2, { boughtAt: at(-210, 12) });
    const old = await mk(1, { boughtAt: at(-900, 12), piece: { status: 'recycled' } });

    const base = (kind: string, piece: any, p: any) => ({
        kind, product_id: piece.product_id, company_id: companyId, productName: piece.productName, piece_id: piece._id, code: piece.code,
        size: piece.size, image: piece.image, user_id: user._id, contact: { name, email: user.email || '', phone: '' }, demo: true, p
    });
    // A repair with its quote waiting for an answer (C44).
    const atelier = settings.secondLife?.repair?.atelier || `${house} Atelier, Milano`;
    await CircularRequest.create({
        ...base('repair', gown, null), ref: await nextRef('repair'), stage: 'quote_sent', status: 'accepted',
        problem: { kind: 'Zip', text: 'The zip at the back sticks and does not close.', photos: [] },
        handIn: { how: 'boutique', place: 'Milano Boutique', day: at(-4, 11) },
        intake: { at: at(-4, 11, 20), by: 'C. Conti', place: 'Milano Boutique', condition: 'Very good', photos: [] },
        repair: { bag: 'RP-043', atelier, sentAt: at(-3, 15) },
        quote: { items: [{ text: 'New zip, hand-sewn', price: 90 }], total: 90, readyBy: at(8, 18), sentAt: at(0, 9, 30) },
        history: [
            { stage: 'requested', status: 'new', note: 'Request sent', by: name, at: at(-6, 18) },
            { stage: 'received', status: 'accepted', note: 'Handed in at Milano Boutique', by: 'C. Conti', at: at(-4, 11, 20) },
            { stage: 'at_atelier', status: 'in_progress', note: `Sent to ${atelier}`, by: 'C. Conti', at: at(-3, 15) },
            { stage: 'quote_sent', status: 'accepted', note: 'Quote sent: €90', by: 'Atelier', at: at(0, 9, 30) }
        ],
        createdAt: at(-6, 18)
    });
    gown.history.push({ text: 'Handed in for repair', place: 'Milano Boutique', at: at(-4, 11, 20) });
    await gown.save();
    // A resale request, to hand in at the boutique (a drop-off for staff).
    const retail = Number(products[2 % products.length].price) || 3200;
    const est = resaleFor(settings, retail, 'Very good');
    await CircularRequest.create({
        ...base('resell', jacket, null), ref: await nextRef('resell'), stage: 'requested', status: 'new',
        problem: { kind: 'Very good', text: 'Worn twice, kept in its garment bag.', photos: [] },
        handIn: { how: 'boutique', place: 'Milano Boutique', day: at(1, 11) },
        offer: { grade: 'Very good', estimate: est.credit, estimateMoney: est.money },
        history: [{ stage: 'requested', status: 'new', note: 'Request sent', by: name, at: at(-1, 20) }],
        createdAt: at(-1, 20)
    });
    // A piece recycled earlier, with its voucher (C65).
    const voucher = await nextVoucher(settings.secondLife?.recycle?.voucher ?? 50);
    await CircularRequest.create({
        ...base('recycle', old, null), ref: await nextRef('recycle'), stage: 'recycled', status: 'completed',
        handIn: { how: 'boutique', place: 'Milano Boutique', day: at(-30, 11) },
        intake: { at: at(-30, 11, 20), by: 'C. Conti', place: 'Milano Boutique', condition: 'Worn', photos: [] },
        recycle: { weight: 1.1, materials: materialsOf(products[1 % products.length]), voucher, voucherAmount: settings.secondLife?.recycle?.voucher ?? 50, bag: 'RB-006' },
        history: [
            { stage: 'requested', status: 'new', note: 'Request sent', by: name, at: at(-32, 18) },
            { stage: 'in_bag', status: 'in_progress', note: 'Handed in at Milano Boutique', by: 'C. Conti', at: at(-30, 11, 20) },
            { stage: 'recycled', status: 'completed', note: 'Made into recycled yarn', by: settings.secondLife?.recycle?.partner || 'Rifibra, Prato', at: at(-12, 10) }
        ],
        createdAt: at(-32, 18)
    });
    old.history.push({ text: 'Recycled into yarn', place: settings.secondLife?.recycle?.partner || 'Rifibra, Prato', at: at(-12, 10) });
    await old.save();
    await ConsumerCredit.create({
        user_id: user._id, company_id: companyId, house, kind: 'voucher', amount: settings.secondLife?.recycle?.voucher ?? 50, code: voucher,
        text: `For recycling ${old.productName}`, expiresAt: at(335, 23), demo: true
    });
};

const STATUS_OF: any = {
    requested: 'new', received: 'accepted', at_atelier: 'in_progress', quote_sent: 'accepted', in_repair: 'in_progress',
    ready: 'in_progress', collected: 'completed', offer_sent: 'accepted', paid: 'completed', returning: 'in_progress',
    returned: 'completed', in_bag: 'in_progress', sent: 'in_progress', recycled: 'completed', declined: 'declined', cancelled: 'cancelled'
};

module.exports = {
    nextRef, nextBagRef, nextVoucher, nextCertificate, collectCode, settingsOf, resaleFor, materialsOf, fullName,
    ensureMyPieces, ensureHouse, ensureConsumerSample, STATUS_OF, at
};
