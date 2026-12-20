const mongoose = require('mongoose');
const Product = require('../models/productModel');
const Company = require('../models/companyModel');
const Brand = require('../models/brandModel');
const User = require('../models/userModel');
const RentalUnit = require('../models/rentalUnitModel');
const Rental = require('../models/rentalModel');
const CleaningBatch = require('../models/cleaningBatchModel');
const StockCount = require('../models/stockCountModel');
const RentalSettings = require('../models/rentalSettingsModel');
const { getNextSequence } = require('../models/counterModel');

// Sample rental data, so that a house sees a filled rental inventory the
// first time it opens one of the rental pages. Only while the site is in its
// pre-release test mode (PREVIEW_AUTO_LOGIN=on); every record is marked
// `demo: true`. All places, partners and consumers are in the EU.

const DAY = 24 * 3600 * 1000;
const isDemoOn = () => String(process.env.PREVIEW_AUTO_LOGIN || '').toLowerCase() === 'on';
const PREVIEW_CONSUMER_EMAIL = () => String(process.env.PREVIEW_CONSUMER_EMAIL || 'chrisgroenev@gmail.com').toLowerCase();

const DEFAULT_PLACES = [
    { name: 'Milano Boutique', city: 'Milano', spots: ['Rail A-01', 'Rail A-02', 'Rail A-03', 'Rail B-01', 'Rail B-02', 'Return desk', 'Cleaning rail'] },
    { name: 'Paris Boutique', city: 'Paris', spots: ['Rail C-01', 'Rail C-02', 'Rail C-03', 'Return desk'] },
    { name: 'Frankfurt DC', city: 'Frankfurt', spots: ['Shelf F-01', 'Shelf F-02', 'Shelf F-03'] }
];
const defaultPartners = (house: string) => [
    { name: 'Atelier Pulito, Milano', city: 'Milano', kind: 'cleaning' },
    { name: 'Pressing Lumière, Paris', city: 'Paris', kind: 'cleaning' },
    { name: `${house || 'House'} Atelier, repairs`, city: 'Milano', kind: 'repair' }
];
const CONSUMERS = [
    ['Giulia Romano', 'Milano'], ['Freja Nielsen', 'København'], ['Sophie Laurent', 'Paris'],
    ['Lena Hoffmann', 'München'], ['Anna de Vries', 'Amsterdam'], ['Marie Dubois', 'Paris'],
    ['Jonas Keller', 'Wien'], ['Lukas Braun', 'München']
];

const firstImage = (p: any) => {
    const list = Array.isArray(p?.images) ? p.images : [];
    const it = list[0];
    if (!it) return '';
    return typeof it === 'string' ? it : (it.url || it.path || it.src || '');
};
const initials = (name: string, n = 2) => String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Za-z]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('').slice(0, n);
// "Vellacorte" -> "VC", "Maison Aurèle" -> "MA"
const housePrefix = (house: string) => {
    const words = String(house || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    const w = (words[0] || 'RN').toUpperCase();
    const cons = w.slice(1).replace(/[AEIOU]/g, '');
    return (w[0] + (cons[0] || w[1] || 'X'));
};
// "Silver Lamé Gown" -> "LG", "Dinner Jacket" -> "DJ", "Gown" -> "GW"
const pieceCode = (name: string) => {
    const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean);
    if (words.length >= 2) return (words[words.length - 2][0] + words[words.length - 1][0]).toUpperCase();
    const w = (words[0] || 'PC').toUpperCase();
    return w[0] + (w.slice(1).replace(/[AEIOU]/g, '')[0] || 'X');
};
const sizesOf = (p: any) => {
    const labels = (Array.isArray(p?.sizes) ? p.sizes : []).map((s: any) => String(s?.label || '').trim()).filter(Boolean);
    if (labels.length) return labels.slice(0, 4);
    return ['IT 38', 'IT 40', 'IT 42'];
};
// Rent for 4 and 8 days and the deposit, from the retail price.
const pricesFor = (p: any) => {
    const price = Number(p?.price) || 0;
    if (!price) return { p4: 120, p8: 170, deposit: 250 };
    const p4 = Math.max(60, Math.round((price * 0.055) / 10) * 10);
    const p8 = Math.round((p4 * 1.45) / 10) * 10;
    const deposit = Math.max(150, Math.round((price * 0.125) / 50) * 50);
    return { p4, p8, deposit };
};
const rentFor = (prices: any, days: number) => {
    if (days <= 4) return prices.p4;
    if (days <= 8) return prices.p8;
    return prices.p8 + Math.round((days - 8) * (prices.p8 / 8));
};

const houseNameOf = async (companyId: any) => {
    const brand = await Brand.findOne({ company_id: companyId, hidden: { $ne: true } }).select('name').lean();
    if (brand?.name) return brand.name;
    const company = await Company.findById(companyId).select('name title').lean();
    return company?.title || company?.name || 'House';
};

/** The settings of a house, made with the defaults when there are none. */
const getSettings = async (companyId: any) => {
    let settings = await RentalSettings.findOne({ company_id: companyId });
    if (settings) return settings;
    const house = await houseNameOf(companyId);
    const products = await Product.find({ company_id: companyId, is_deleted: { $ne: true } }).select('name price').limit(30).lean();
    try {
        settings = await RentalSettings.create({
            company_id: companyId,
            places: DEFAULT_PLACES,
            partners: defaultPartners(house),
            prices: products.map((p: any) => ({ product_id: p._id, name: p.name, ...pricesFor(p) }))
        });
    } catch (e) {
        settings = await RentalSettings.findOne({ company_id: companyId });
    }
    return settings;
};

const nextUnitCode = async (prefix: string, pc: string) => {
    const n = await getNextSequence(`rental:unit:${prefix}-${pc}`);
    return `${prefix}-${pc}-${String(n).padStart(3, '0')}`;
};
const nextRentalRef = async () => `RN-${2000 + await getNextSequence('rental:rn')}`;
const nextBatchRef = async (kind: string) => kind === 'repair'
    ? `RP-${String(40 + await getNextSequence('rental:rp')).padStart(3, '0')}`
    : `CB-${100 + await getNextSequence('rental:cb')}`;

const at = (dayOffset: number, hour = 10, minute = 0) => {
    const d = new Date();
    d.setHours(hour, minute, 0, 0);
    return new Date(d.getTime() + dayOffset * DAY);
};

/** Rentals for the test consumer account, so My rentals is not empty. */
const seedConsumerRentals = async (companyId: any, user: any) => {
    const units = await RentalUnit.find({ company_id: companyId, status: 'available', demo: true }).limit(40);
    if (units.length < 4) return 0;
    const settings = await getSettings(companyId);
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.name || 'Test consumer';
    const priceOf = (u: any) => (settings.prices || []).find((x: any) => String(x.product_id) === String(u.product_id)) || { p4: 120, p8: 170, deposit: 250 };
    const byProduct: any = {};
    units.forEach((u: any) => { (byProduct[String(u.product_id)] = byProduct[String(u.product_id)] || []).push(u); });
    const groups = Object.values(byProduct) as any[];
    const pick = (i: number) => { const g = groups[i % groups.length]; return g.shift() || groups.flat().find((u: any) => u.status === 'available'); };
    const plan = [
        { status: 'requested', from: 10, until: 14, how: 'boutique' },
        { status: 'ready', from: 0, until: 5, how: 'courier' },
        { status: 'active', from: -2, until: 3, how: 'boutique' },
        { status: 'completed', from: -30, until: -26, how: 'boutique' }
    ];
    let made = 0;
    for (let i = 0; i < plan.length; i++) {
        const p = plan[i];
        const unit = pick(i);
        if (!unit) continue;
        const prices = priceOf(unit);
        const days = p.until - p.from;
        const doc: any = {
            ref: await nextRentalRef(), company_id: companyId, user_id: user._id,
            consumer: { name, city: 'Milano', email: user.email || '' },
            items: [{ unit_id: p.status === 'requested' ? null : unit._id, code: p.status === 'requested' ? '' : unit.code, product_id: unit.product_id, productName: unit.productName, image: unit.image, size: unit.size, conditionOut: p.status === 'active' || p.status === 'completed' ? 'Very good' : '', conditionBack: p.status === 'completed' ? 'Very good' : '', back: p.status === 'completed' }],
            from: at(p.from, 14), until: at(p.until, 19),
            pickup: { how: p.how, place: 'Milano Boutique', time: '14:00', address: p.how === 'courier' ? 'Via Solferino 12, 20121 Milano' : '' },
            returnTo: 'Milano Boutique', price: rentFor(prices, days), deposit: prices.deposit,
            status: p.status, source: 'app', demo: true,
            history: [{ status: 'requested', text: 'Request sent', by: name, at: at(p.from - 4, 16) }]
        };
        if (p.status !== 'requested') doc.history.push({ status: 'approved', text: 'Request approved', by: 'Boutique', at: at(p.from - 3, 11) });
        if (p.status === 'ready') doc.history.push({ status: 'ready', text: 'On the way to you by courier', by: 'C. Conti', at: at(0, 9) });
        if (p.status === 'active' || p.status === 'completed') {
            doc.handover = { at: at(p.from, 14, 5), by: 'C. Conti', signedBy: name, photos: [], condition: 'Very good' };
            doc.history.push({ status: 'active', text: 'Handed over at Milano Boutique', by: 'C. Conti', at: at(p.from, 14, 5) });
        }
        if (p.status === 'completed') {
            doc.returnCheck = { at: at(p.until, 11), by: 'L. Weber' };
            doc.history.push({ status: 'completed', text: 'Returned and checked, deposit refunded', by: 'L. Weber', at: at(p.until, 11) });
        }
        const rental = await Rental.create(doc);
        made++;
        if (p.status === 'requested') continue;
        if (p.status === 'completed') {
            unit.rentals += 1;
            unit.history.push({ text: `Rented by ${name}`, ref: rental.ref, place: 'Milano Boutique', at: at(p.from, 14) });
        } else {
            unit.status = p.status === 'active' ? 'on_rent' : 'reserved';
            if (p.status === 'ready') { unit.status = 'on_the_way'; unit.place = 'Courier to the consumer'; }
            if (p.status === 'active') { unit.place = 'With the consumer'; unit.rentals += 1; }
            unit.rental_id = rental._id;
            unit.history.push({ text: p.status === 'active' ? `Handed over to ${name}` : `Sent to ${name} by courier`, ref: rental.ref, place: 'Milano Boutique', by: 'C. Conti', at: at(p.from, 14) });
        }
        await unit.save();
    }
    return made;
};

/**
 * Fills a house's rental inventory with sample pieces, rentals and cleaning
 * batches, once. Safe to call on every request: it returns at once when the
 * house was already filled, has its own pieces, or the test mode is off.
 */
const ensureCompanyDemo = async (companyId: any) => {
    if (!companyId || !isDemoOn()) return;
    const settings = await getSettings(companyId);
    if (!settings || settings.demoSeeded) return;
    // Claim the seeding, so two requests at once do not both fill it.
    const claimed = await RentalSettings.findOneAndUpdate({ _id: settings._id, demoSeeded: false }, { $set: { demoSeeded: true } });
    if (!claimed) return;
    if (await RentalUnit.countDocuments({ company_id: companyId })) return;

    const house = await houseNameOf(companyId);
    const prefix = housePrefix(house);
    const products = (await Product.find({ company_id: companyId, is_deleted: { $ne: true } })
        .select('name images sizes price brandInfo').sort({ createdAt: -1 }).limit(8).lean())
        .filter((p: any) => firstImage(p));
    if (!products.length) return;

    // 1. Pieces: 8 of each product, over the three places.
    const units: any[] = [];
    const where = ['Milano Boutique', 'Milano Boutique', 'Paris Boutique', 'Milano Boutique', 'Paris Boutique', 'Milano Boutique', 'Frankfurt DC', 'Paris Boutique'];
    for (const p of products) {
        const pc = pieceCode(p.name);
        const sizes = sizesOf(p);
        for (let i = 0; i < 8; i++) {
            const place = where[i];
            const spots = (DEFAULT_PLACES.find((x) => x.name === place) as any).spots;
            units.push({
                code: await nextUnitCode(prefix, pc), company_id: companyId, product_id: p._id,
                productName: p.name, image: firstImage(p), size: sizes[i % sizes.length],
                place, spot: spots[i % 3], status: 'available', condition: i % 5 === 4 ? 'Good' : 'Very good',
                lastScan: { at: at(-(i % 3), 8, 10 + i), by: 'C. Conti', place, how: 'RFID' },
                history: [
                    { text: 'Made in Milano', place: `${house} Atelier`, at: at(-210 + i, 10) },
                    { text: 'Received as new', place, by: 'C. Conti', at: at(-200 + i, 11) }
                ],
                demo: true
            });
        }
    }
    const docs = await RentalUnit.insertMany(units);
    const byProduct = (pi: number) => docs.filter((u: any) => String(u.product_id) === String(products[pi % products.length]._id));
    const takeUnit = (pi: number, place?: string) => {
        const list = byProduct(pi);
        const u = list.find((x: any) => x.status === 'available' && (!place || x.place === place)) || list.find((x: any) => x.status === 'available')
            || docs.find((x: any) => x.status === 'available');
        if (u) u.status = '_taken';
        return u;
    };
    const priceOf = (pi: number) => (settings.prices || []).find((x: any) => String(x.product_id) === String(products[pi % products.length]._id)) || pricesFor(products[pi % products.length]);

    // 2. Rentals in every state.
    // [status, consumer, products, from, until, pickup, extra]
    const plan: any[] = [
        ['requested', 1, [0], 13, 20, 'courier', { received: -2 }],
        ['requested', 4, [0, 2], 25, 29, 'courier', { received: -2 }],
        ['requested', 4, [1], 8, 12, 'boutique', { received: 0 }],
        ['active', 1, [0], -3, 3, 'courier', { extension: 4 }],
        ['approved', 3, [2], 6, 9, 'boutique', {}],
        ['ready', 0, [0, 2], 0, 4, 'boutique', {}],
        ['ready', 2, [3], -1, 4, 'courier', {}],
        ['active', 0, [1], -5, 3, 'boutique', {}],
        ['active', 6, [3], -2, 5, 'boutique', {}],
        ['return_planned', 3, [0], -4, 3, 'courier', {}],
        ['active', 0, [2], -9, -5, 'boutique', {}],
        ['inspection', 2, [1, 3], -6, -1, 'boutique', { stain: 1 }],
        ['completed', 1, [0], -11, -4, 'courier', {}],
        ['completed', 5, [2], -14, -10, 'boutique', {}],
        ['completed', 6, [2], -19, -11, 'boutique', { kept: 45 }],
        ['completed', 7, [1], -22, -18, 'courier', {}],
        ['completed', 2, [0], -26, -22, 'boutique', {}],
        ['completed', 0, [3], -60, -56, 'boutique', {}],
        ['declined', 5, [3], 2, 5, 'boutique', { reason: 'The size is not free on these dates' }],
        ['cancelled', 7, [1], 4, 8, 'boutique', {}]
    ];
    for (const [status, ci, pis, from, until, how, extra] of plan) {
        const [name, city] = CONSUMERS[ci];
        const homePlace = city === 'Paris' ? 'Paris Boutique' : 'Milano Boutique';
        const items: any[] = [];
        const used: any[] = [];
        let price = 0;
        let deposit = 0;
        for (const pi of pis) {
            const pr = priceOf(pi);
            price += rentFor(pr, until - from);
            deposit += pr.deposit;
            if (status === 'requested' || status === 'declined' || status === 'cancelled') {
                const p = products[pi % products.length];
                items.push({ product_id: p._id, productName: p.name, image: firstImage(p), size: sizesOf(p)[1 % sizesOf(p).length] });
                continue;
            }
            const u = takeUnit(pi, homePlace);
            if (!u) continue;
            used.push(u);
            const done = status === 'completed' || status === 'inspection';
            const stained = extra.stain && pis.indexOf(pi) === 1;
            items.push({
                unit_id: u._id, code: u.code, product_id: u.product_id, productName: u.productName, image: u.image, size: u.size,
                conditionOut: ['active', 'return_planned', 'completed', 'inspection'].includes(status) ? 'Very good' : '',
                conditionBack: done ? (stained ? 'Wine stain on the left sleeve' : (extra.kept ? 'Stain' : 'Good, worn')) : '',
                back: done
            });
        }
        if (!items.length) continue;
        const received = at((extra.received ?? (from - 4)), 16, 20);
        const history: any[] = [{ status: 'requested', text: 'Request sent', by: name, at: received }];
        if (!['requested', 'declined', 'cancelled'].includes(status)) history.push({ status: 'approved', text: 'Request approved', by: 'Boutique', at: at(from - 3, 11, 20) });
        if (status === 'declined') history.push({ status: 'declined', text: extra.reason, by: 'Boutique', at: at(-1, 10) });
        if (status === 'cancelled') history.push({ status: 'cancelled', text: 'Cancelled by the consumer', by: name, at: at(-1, 12) });
        if (['ready', 'active', 'return_planned', 'inspection', 'completed'].includes(status)) history.push({ status: 'ready', text: how === 'courier' ? 'Sent by courier' : 'Prepared and steamed', by: 'C. Conti', at: at(Math.min(from, 0), 8, 15) });
        const handedOver = ['active', 'return_planned', 'inspection', 'completed'].includes(status);
        if (handedOver) history.push({ status: 'active', text: how === 'courier' ? 'Received by the consumer' : `Handed over at ${homePlace}`, by: 'C. Conti', at: at(from, 14, 5) });
        if (status === 'return_planned') history.push({ status: 'return_planned', text: 'Courier pick-up planned', by: name, at: at(-1, 9) });
        if (status === 'inspection') history.push({ status: 'inspection', text: `Returned to ${homePlace}`, by: 'L. Weber', at: at(0, 9, 40) });
        if (status === 'completed') history.push({ status: 'completed', text: extra.kept ? `€${extra.kept} kept for a stain, rest refunded` : 'Returned and checked, deposit refunded', by: 'L. Weber', at: at(until, 11) });

        const rental = await Rental.create({
            ref: await nextRentalRef(), company_id: companyId, consumer: { name, city, email: '' },
            items, from: at(from, 14), until: at(until, 19),
            pickup: { how, place: homePlace, time: '14:00', address: how === 'courier' ? `Courier to ${city}` : '' },
            returnTo: homePlace, price, deposit, depositKept: extra.kept || 0, keptFor: extra.kept ? 'Stain treatment' : '',
            status, source: 'app', declineReason: extra.reason || '', demo: true,
            extension: extra.extension ? { days: extra.extension, price: Math.round(price / (until - from) * extra.extension), status: 'asked', at: at(0, 8) } : undefined,
            handover: handedOver ? { at: at(from, 14, 5), by: 'C. Conti', signedBy: name, photos: [], condition: 'Very good' } : undefined,
            returnPlan: status === 'return_planned' ? { how: 'Courier pick-up', day: at(until, 10), code: '' } : undefined,
            returnCheck: status === 'completed' ? { at: at(until, 11), by: 'L. Weber' } : (status === 'inspection' ? { at: at(0, 9, 40), by: 'L. Weber' } : undefined),
            messages: status === 'ready' ? [{ text: 'Ready for pick-up', at: at(0, 10, 5) }, { text: 'Request confirmed', at: at(from - 3, 11, 20) }] : [],
            history
        });
        for (const u of used) {
            const st = status === 'approved' ? 'reserved'
                : status === 'ready' ? (how === 'courier' ? 'on_the_way' : 'reserved')
                : (status === 'active' || status === 'return_planned') ? 'on_rent'
                : status === 'inspection' ? 'inspection' : 'available';
            u.status = st;
            if (st === 'on_rent') { u.place = 'With the consumer'; u.spot = ''; }
            if (st === 'on_the_way') { u.place = 'Courier to the consumer'; u.spot = ''; }
            if (st === 'inspection') { u.place = homePlace; u.spot = 'Return desk'; u.lastScan = { at: at(0, 9, 40), by: 'L. Weber', place: homePlace, how: 'RFID' }; }
            if (st === 'reserved') u.lastScan = { at: at(0, 8, 15), by: 'C. Conti', place: u.place, how: 'RFID' };
            u.rental_id = st === 'available' ? null : rental._id;
            if (handedOver) u.rentals += 1;
            u.history.push({ text: st === 'reserved' ? `Reserved for ${rental.ref}` : handedOver ? `Rented by ${name}` : `Sent to ${name}`, ref: rental.ref, place: homePlace, by: 'C. Conti', at: at(Math.min(from, 0), 8, 15) });
            if (status === 'completed') u.history.push({ text: 'Back from the cleaner', place: homePlace, by: 'C. Conti', at: at(until + 2, 10) });
            if (status === 'inspection') u.history.push({ text: 'Returned by the consumer', place: homePlace, by: 'L. Weber', at: at(0, 9, 40) });
        }
    }

    // 3. Cleaning and repair batches.
    const batch = async (kind: string, partner: string, from: string, status: string, sent: number | null, back: number, n: number, opts: any = {}) => {
        const items: any[] = [];
        for (let i = 0; i < n; i++) {
            const u = takeUnit(i + (opts.offset || 0), from);
            if (!u) break;
            const isBack = status === 'completed' || (opts.backCount != null && i < opts.backCount);
            items.push({
                unit_id: u._id, code: u.code, productName: u.productName, image: u.image, size: u.size,
                reason: kind === 'repair' ? (i ? 'Loose hook' : 'Seam on the back') : (i === 0 && opts.stain ? 'Stain treatment' : 'Cleaning'),
                result: isBack ? 'back' : (status === 'sent' && opts.backCount != null ? 'not_back' : null),
                cleanerSays: !isBack && opts.backCount != null ? 'Needs 2 more days' : '',
                scannedAt: isBack ? at(back, 10, 40 + i) : null, scannedBy: isBack ? 'C. Conti' : ''
            });
            if (isBack) {
                u.status = 'available';
                u.history.push({ text: 'Back from the cleaner', place: from, by: 'C. Conti', at: at(back, 10, 40) });
            } else if (status === 'to_send') {
                u.status = 'cleaning'; u.place = from; u.spot = 'Cleaning rail';
            } else {
                u.status = kind === 'repair' ? 'repair' : 'cleaning'; u.place = partner; u.spot = '';
                u.history.push({ text: kind === 'repair' ? 'Sent for repair' : 'Sent to the cleaner', place: partner, by: 'C. Conti', at: at(sent || 0, 15) });
            }
            u._batch = true;
            u._pendingBatch = !isBack;
        }
        if (!items.length) return;
        const doc = await CleaningBatch.create({
            ref: await nextBatchRef(kind), company_id: companyId, kind, partner, from,
            pickupAt: sent == null ? at(0, 15) : at(sent, 15), backBy: at(back, 18), note: opts.note || '',
            status, sentAt: sent == null ? null : at(sent, 15), sentBy: sent == null ? '' : 'C. Conti',
            completedAt: status === 'completed' ? at(back, 11) : null, items, demo: true
        });
        for (const it of items) {
            const u = docs.find((x: any) => String(x._id) === String(it.unit_id));
            if (u && u._pendingBatch) u.batch_id = doc._id;
        }
    };
    const partners = defaultPartners(house);
    await batch('cleaning', partners[0].name, 'Milano Boutique', 'completed', -12, -9, 3, { offset: 0 });
    await batch('cleaning', partners[1].name, 'Paris Boutique', 'completed', -9, -6, 2, { offset: 1 });
    await batch('cleaning', partners[0].name, 'Milano Boutique', 'completed', -6, -2, 3, { offset: 2 });
    await batch('cleaning', partners[0].name, 'Milano Boutique', 'to_send', null, 2, 4, { offset: 3, stain: true, note: 'Silk lamé by hand only.' });
    await batch('cleaning', partners[0].name, 'Milano Boutique', 'sent', -4, 0, 5, { offset: 1, backCount: 4 });
    await batch('cleaning', partners[1].name, 'Paris Boutique', 'sent', -7, -3, 3, { offset: 2 });
    await batch('repair', partners[2].name, 'Milano Boutique', 'sent', -10, 2, 2, { offset: 0 });

    // 4. A delivery of new pieces on its way, and pieces back to the shelf.
    const p0 = products[0];
    const sizes0 = sizesOf(p0);
    const delivery = `D-${300 + await getNextSequence('rental:delivery')}`;
    const fresh: any[] = [];
    for (let i = 0; i < 4; i++) {
        fresh.push({
            code: await nextUnitCode(prefix, pieceCode(p0.name)), company_id: companyId, product_id: p0._id, productName: p0.name,
            image: firstImage(p0), size: sizes0[i % sizes0.length], place: 'Milano Boutique', spot: '', status: 'on_the_way',
            delivery, deliveryFrom: 'Frankfurt DC',
            history: [{ text: 'Made in Milano', place: `${house} Atelier`, at: at(-12, 10) }, { text: `On the way, delivery ${delivery}`, place: 'Frankfurt DC', at: at(-1, 16) }],
            demo: true
        });
    }
    await RentalUnit.insertMany(fresh);
    for (const u of docs) {
        if (u.status === '_taken') u.status = 'available';
        delete u._batch; delete u._pendingBatch;
        await u.save();
    }

    // 5. Yesterday's stock count at Milano.
    const milano = docs.filter((u: any) => u.place === 'Milano Boutique' && u.status === 'available');
    if (milano.length > 2) {
        const missing = milano[milano.length - 1];
        await StockCount.create({
            company_id: companyId, place: 'Milano Boutique', by: 'C. Conti', expected: milano.length,
            found: milano.slice(0, -1).map((u: any) => u.code),
            missing: [{ code: missing.code, productName: missing.productName, size: missing.size, lastSeen: 'Milano Boutique, 2 days ago' }],
            notExpected: [], demo: true, createdAt: at(-1, 18)
        });
    }

    // 6. The test consumer's own rentals.
    const user = await User.findOne({ email: PREVIEW_CONSUMER_EMAIL() });
    if (user && !(await Rental.countDocuments({ user_id: user._id }))) await seedConsumerRentals(companyId, user);
};

/** When the test consumer opens My rentals with none: fill a house that rents. */
const ensureConsumerDemo = async (user: any) => {
    if (!isDemoOn() || !user) return;
    if (String(user.email || '').toLowerCase() !== PREVIEW_CONSUMER_EMAIL()) return;
    if (await Rental.countDocuments({ user_id: user._id })) return;
    const brand = await Brand.findOne({ name: /vellacorte/i }).select('company_id').lean();
    let companyId = brand?.company_id;
    if (!companyId) {
        const any = await RentalSettings.findOne({ demoSeeded: true }).select('company_id').lean();
        companyId = any?.company_id;
    }
    if (!companyId) return;
    await ensureCompanyDemo(companyId);
    if (!(await Rental.countDocuments({ user_id: user._id }))) await seedConsumerRentals(companyId, user);
};

/**
 * Test mode only: a company without products of its own (such as the
 * platform's staff test account) is shown the Vellacorte house's rentals.
 * Otherwise the company itself.
 */
const houseCache = new Map<string, any>();
const demoHouseFor = async (companyId: any) => {
    if (!isDemoOn() || !companyId) return companyId;
    const key = String(companyId);
    if (houseCache.has(key)) return houseCache.get(key);
    let result = companyId;
    const own = await Product.countDocuments({ company_id: companyId, is_deleted: { $ne: true } });
    if (!own) {
        const brand = await Brand.findOne({ name: /vellacorte/i }).select('company_id').lean();
        if (brand?.company_id) result = brand.company_id;
    }
    houseCache.set(key, result);
    return result;
};

/** For the platform admin: fill the Vellacorte house, so every page has data. */
const ensureAnyDemo = async () => {
    if (!isDemoOn()) return;
    const brand = await Brand.findOne({ name: /vellacorte/i }).select('company_id').lean();
    if (brand?.company_id) await ensureCompanyDemo(brand.company_id);
};

module.exports = {
    ensureCompanyDemo, ensureConsumerDemo, ensureAnyDemo, demoHouseFor, getSettings, pricesFor, rentFor,
    nextUnitCode, nextRentalRef, nextBatchRef, housePrefix, pieceCode, houseNameOf, firstImage, sizesOf, isDemoOn
};
