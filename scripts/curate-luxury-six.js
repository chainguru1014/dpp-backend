/* eslint-disable no-console */
// A small high-end catalogue (client 2026-12-08: "I don't need so many
// brands, products or categories — every picture should look like luxury
// e-commerce"): six pieces, each shot in a studio on a plain backdrop, in two
// houses and five categories, with every product page filled in.
//  - Maison Aurèle (Paris): Dove Grey Double-Breasted Coat (new), Oatmeal
//    Brushed Wool Sweater (new), Bottle Green Collared Dress (moved here).
//  - Vellacorte (Milan): Black Lambskin Biker Jacket, Silver Lamé Corset Gown,
//    Black Satin-Lapel Dinner Jacket.
//  Every other apparel product, and Ashcombe & Rhys, is hidden (kept in the
//  database; is_deleted + hiddenCurated, brand hidden). EU places only.
// Files must already be in dist/uploads: lx-grey-coat-*.jpg, lx-oat-knit-*.jpg,
// doc-<sku>-{care-guide,safety,composition}.pdf.
//   node scripts/curate-luxury-six.js
//   node scripts/curate-luxury-six.js --restore   (shows the hidden ones again)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const D = (p) => require(path.join(__dirname, '..', 'dist', p));
const Product = D('models/productModel');
const QRcode = D('models/qrcodeModel');
const ProductIdentifier = D('models/productIdentifierModel');
const ScanRecord = D('models/scanRecordModel');
const PMC = D('models/pmcModel');
const ProductHolding = D('models/productHoldingModel');
const { resolvePmc } = D('services/pmcService');
const { buildPublicProductUrl, buildDigitalLinkUrl } = D('utils/publicUrl');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const KEEP = ['AUR-CT-GR04', 'AUR-KN-OT05', 'ASR-DR-GR02', 'VLC-LJ-BK01', 'VLC-EV-SV02', 'VLC-TX-BK03'];
const SHOPPER = '6ad4f28e6f830fd6de197084';
const OTHER_USERS = ['6ae1d1e50f3c4bb3b24a7765', '6aeae05900aac9be0ebc114d', '6ae9bd6200aac9be0ebc0bed'];
const EU_CITIES = [['Germany', 'Berlin', 'Berlin', 52.52, 13.40, 10], ['Germany', 'Bavaria', 'Munich', 48.14, 11.58, 8], ['France', 'Île-de-France', 'Paris', 48.86, 2.35, 12], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 10], ['Spain', 'Madrid', 'Madrid', 40.42, -3.70, 6], ['Netherlands', 'North Holland', 'Amsterdam', 52.37, 4.90, 6], ['Belgium', 'Brussels', 'Brussels', 50.85, 4.35, 4], ['Austria', 'Vienna', 'Vienna', 48.21, 16.37, 4], ['Ireland', 'Leinster', 'Dublin', 53.35, -6.26, 3], ['Denmark', 'Capital Region', 'Copenhagen', 55.68, 12.57, 3]];
let seed = 20261209;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };
const range = (slug, n) => Array.from({ length: n }, (_, i) => `lx-${slug}-${i + 1}.jpg`);

// Care symbols, impact and documents for every kept piece.
const CARE_ICONS = {
  'AUR-CT-GR04': ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_low', 'dry_clean_P'],
  'AUR-KN-OT05': ['wash_hand', 'bleach_no', 'tumble_dry_no', 'dry_flat', 'iron_low'],
  'ASR-DR-GR02': ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_low', 'dry_clean_P'],
  'VLC-LJ-BK01': ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_no', 'dry_clean_no'],
  'VLC-EV-SV02': ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_no', 'dry_clean_P'],
  'VLC-TX-BK03': ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_low', 'dry_clean_P'],
};
const IMPACT = {
  'AUR-CT-GR04': ['7.8 kg CO₂e (recycled cashmere)', '1,450 litres', '19 kWh (mill on renewable power)'],
  'AUR-KN-OT05': ['5.1 kg CO₂e (recycled cashmere)', '980 litres', '9 kWh (renewable power)'],
  'ASR-DR-GR02': ['2.4 kg CO₂e', '620 litres', '6 kWh (renewable power)'],
  'VLC-LJ-BK01': ['3.9 kg CO₂e (chrome-free tanning)', '2,100 litres (closed-loop tannery)', '14 kWh'],
  'VLC-EV-SV02': ['2.2 kg CO₂e', '540 litres', '8 kWh (renewable power)'],
  'VLC-TX-BK03': ['3.1 kg CO₂e', '780 litres', '11 kWh (renewable power)'],
};
const docsFor = (sku, house) => [
  { title: 'Care and repair guide', kind: 'care-guide', issuer: house, date: '2026-10-15', fileUrl: `doc-${sku.toLowerCase()}-care-guide.pdf`, note: 'Everyday care, storage and repairs' },
  { title: 'Product safety information', kind: 'safety', issuer: house, date: '2026-10-15', fileUrl: `doc-${sku.toLowerCase()}-safety.pdf`, note: 'Manufacturer, use and contact (GPSR)' },
  { title: 'Fibre composition statement', kind: 'composition', issuer: house, date: '2026-10-15', fileUrl: `doc-${sku.toLowerCase()}-composition.pdf`, note: 'Fibres and percentages (EU 1007/2011)' },
];
const RWS = { title: 'Responsible Wool Standard (RWS)', issuer: 'Textile Exchange', content: 'The wool comes from farms that care for the sheep and the land they graze.', validUntil: '2027-06-30' };
const GRS = { title: 'Global Recycled Standard (GRS)', issuer: 'Textile Exchange', content: 'The recycled cashmere is traced from the collected garments to the yarn.', validUntil: '2027-04-30' };
const OEKO = { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' };
const INT = (stock) => ['XS', 'S', 'M', 'L', 'XL'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 5 - (stock[i] || 0)) }));

const NEW = [
  { sku: 'AUR-CT-GR04', slug: 'grey-coat', n: 9, name: 'Dove Grey Double-Breasted Coat', model: 'Double-breasted · wool and recycled cashmere', cat: 'outerwear', type: "Women's coat", color: 'Dove grey', colorHex: '#b9b4b0', price: 3200, date: '2026-10-20',
    detail: 'Double-face wool and recycled cashmere\nDouble-breasted with horn buttons\nNotch lapels, dropped shoulders\nCupro lining, seams finished by hand',
    about: 'A double-breasted coat in a soft dove-grey wool with recycled cashmere, cut long and relaxed in our Paris atelier. The cloth is woven in Biella; the cashmere is recovered from garments and re-spun in Prato. Its Digital Product Passport records every mill, every repair and every owner.',
    facts: { material: '70% virgin wool, 20% recycled cashmere', fit: 'Relaxed — take your usual size', wash: 'Dry clean only', durability: 'Made to last a lifetime with care' },
    materials: [['Virgin wool, double face', 70, 'Biella, Italy', 'Lanificio Biellese (mill)'], ['Recycled cashmere', 20, 'Prato, Italy', 'Lanificio Pratese (recycled cashmere)'], ['Cupro lining', 8, 'Como, Italy', 'Seteria Lariana'], ['Horn buttons', 2, 'Lombardy, Italy', 'Bottonificio Lombardo']],
    from: 'Paris, France', km: 570, certs: [RWS, GRS], care: { description: 'Dry clean only. Brush after wearing and hang on a shaped hanger.', tips: ['Dry clean only, at most twice a season', 'Brush with a soft clothes brush after wearing', 'Hang on a broad shaped hanger', 'Store in a breathable garment bag with cedar'] } },
  { sku: 'AUR-KN-OT05', slug: 'oat-knit', n: 12, name: 'Oatmeal Brushed Wool Sweater', model: 'Brushed merino and recycled cashmere · crew neck', cat: 'knitwear', type: 'Crew-neck sweater', color: 'Oatmeal', colorHex: '#cdb49a', price: 890, date: '2026-10-28',
    detail: 'Brushed merino and recycled cashmere\nRelaxed crew neck, dropped shoulders\nRibbed cuffs and hem\nFully fashioned, linked by hand',
    about: 'A relaxed crew-neck sweater in brushed merino and recycled cashmere, light as air and warm. Each panel is knitted to shape in Prato and linked by hand, so it keeps its line and softens with every wear.',
    facts: { material: '70% merino wool, 30% recycled cashmere', fit: 'Relaxed — size down for a closer fit', wash: 'Hand wash cold, dry flat', durability: 'Darning and re-knitting in our atelier' },
    materials: [['Merino wool', 70, 'Extremadura, Spain', 'Extremadura merino cooperative'], ['Recycled cashmere', 30, 'Prato, Italy', 'Lanificio Pratese (recycled cashmere)']],
    from: 'Prato, Italy', km: 990, certs: [RWS, GRS, OEKO], care: { description: 'Hand wash cold or dry clean. Dry flat; never hang.', tips: ['Hand wash cold with wool detergent', 'Roll in a towel, then dry flat', 'Fold — never hang', 'De-pill gently with a cashmere comb'] } },
];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');

  if (process.argv.includes('--restore')) {
    const r = await products.updateMany({ hiddenCurated: true }, { $set: { is_deleted: false }, $unset: { hiddenCurated: '' } });
    await db.collection('brands').updateMany({ name: 'Ashcombe & Rhys' }, { $set: { hidden: false } });
    console.log('shown again', r.modifiedCount);
    process.exit(0);
  }

  const backup = { products: await products.find({ 'brandInfo.name': { $in: ['Maison Aurèle', 'Vellacorte', 'Ashcombe & Rhys'] } }).toArray(), brands: await db.collection('brands').find({}).toArray() };
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-curate-six.json`;
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log('backup', file);

  const need = [...NEW.flatMap((d) => range(d.slug, d.n)), ...KEEP.flatMap((s) => docsFor(s, '').map((x) => x.fileUrl))];
  const missing = need.filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing', missing.slice(0, 5)); process.exit(1); }

  const co = async (email) => db.collection('companies').findOne({ email });
  const aurele = await co('atelier@aurele-demo.example');
  const aureleBrand = await db.collection('brands').findOne({ company_id: aurele._id });
  const brandInfoOf = (b) => ({ name: b.name, detail: b.detail || '', websiteUrl: '', logoUrl: b.logoUrl || '', coverUrl: b.coverUrl || '' });
  const service = { email: 'service@aurele-demo.example', phone: '+33 1 00 00 19 61' };

  // 1. The two new pieces (Maison Aurèle), modelled on an existing one.
  const template = await products.findOne({ skuStyleNumber: 'AUR-CT-CM01' });
  const created = [];
  for (const [i, d] of NEW.entries()) {
    let prod = await Product.findOne({ skuStyleNumber: d.sku });
    if (!prod) {
      const gtin = ean13(`4560473${String(100 + i).padStart(5, '0')}`);
      const co2t = `${(d.km * 0.0002).toFixed(2)} kg CO₂e`;
      prod = await Product.create({
        company_id: aurele._id, current_owner: { kind: 'Company', id: aurele._id },
        name: d.name, model: d.model, detail: d.detail, aboutProduct: d.about, productType: d.type, color: d.color, colorHex: d.colorHex,
        size: 'XS / S / M / L / XL', sizes: INT([1, 3, 4, 3, 1]), sizeSystem: 'INT', manufactureDate: d.date, warrantyStatus: 'Active', warrantyValidYears: 2,
        detailFacts: { ...d.facts, traceableIdentity: 'Traceable' }, itemCategory: d.cat, skuStyleNumber: d.sku, gtin: `0${gtin}`, gs1DigitalLink: true,
        brandInfo: brandInfoOf(aureleBrand), price: d.price, currency: 'EUR', purchaseUrl: '', certifications: d.certs, images: range(d.slug, d.n), files: [], videos: [],
        warrantyAndGuarantee: { images: [], files: [], videos: [], warranty: { period: 2, unit: 0, notime: false, lifetime: false }, guarantee: { period: 0, unit: 0, notime: false, lifetime: false } },
        materialSize: { size: 'XS / S / M / L / XL', materials: d.materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })) },
        maintenance: { iconIds: [], ...d.care }, disposal: { repairUrl: '', reuseUrl: '', rentalUrl: '', disposeUrl: '' },
        circularity: template && template.circularity,
        traceabilityEsg: { madeIn: d.from, originCountry: d.from.split(', ').pop(), materialOrigins: d.materials.map(([m, , country, companyName]) => ({ material: m, country, companyName, icon: '' })), shippingLog: `Shipped from ${d.from} to Frankfurt, Germany`, distance: `${d.km} km`, co2Production: d.sku === 'AUR-CT-GR04' ? '16 kg CO₂e' : '7 kg CO₂e', co2Transportation: co2t, route: { origin: d.from, destination: 'Frankfurt, Germany', mode: 'Road', emissions: co2t } },
        sustainabilityImpact: { co2Avoided: '', waterSaved: '', energySaved: '', items: [] }, tabVideos: { materials: [], care: [], dispose: [], traceability: [], warranty: [] },
        total_minted_amount: 0, printed_amount: 0,
      });
      console.log('product', d.name, String(prod._id));
      created.push({ doc: prod, gtin, index: i });
    }
  }

  // 2. The green dress moves to Maison Aurèle (made in Paris).
  const dress = await products.findOne({ skuStyleNumber: 'ASR-DR-GR02' });
  if (dress && String(dress.company_id) !== String(aurele._id)) {
    const circ = { ...(dress.circularity || {}) };
    for (const [k, word] of Object.entries({ repair: 'Atelier', resell: 'Pre-Owned', rent: 'Rental', recycle: 'take-back' })) if (circ[k]) circ[k] = { ...circ[k], partnerName: `Maison Aurèle ${word}`, ...service };
    const t = dress.traceabilityEsg || {};
    await products.updateOne({ _id: dress._id }, { $set: { company_id: aurele._id, current_owner: { kind: 'Company', id: aurele._id }, brandInfo: brandInfoOf(aureleBrand), circularity: circ, aboutProduct: String(dress.aboutProduct || '').replace(/Dublin|London/g, 'Paris'), traceabilityEsg: { ...t, madeIn: 'Paris, France', originCountry: 'France', shippingLog: 'Shipped from Paris, France to Frankfurt, Germany', distance: '570 km', co2Transportation: '0.11 kg CO₂e', route: { ...(t.route || {}), origin: 'Paris, France', destination: 'Frankfurt, Germany', mode: 'Road', emissions: '0.11 kg CO₂e' } } } });
    for (const c of ['qrcodes', 'productidentifiers', 'pmcs', 'pmcidentifiers']) await db.collection(c).updateMany({ product_id: dress._id }, { $set: { company_id: aurele._id } });
    await db.collection('productholdings').updateMany({ product_id: dress._id, 'owner.kind': 'Company' }, { $set: { 'owner.id': aurele._id, 'owner.name': 'Maison Aurèle' } });
    console.log('moved', dress.name);
  }

  // 3. Every kept piece complete: documents, care symbols, impact; the
  //    category tile is the piece's own studio photo (no cut-out).
  for (const sku of KEEP) {
    const p = await products.findOne({ skuStyleNumber: sku });
    if (!p) { console.log('not found', sku); continue; }
    const [co2Avoided, waterSaved, energySaved] = IMPACT[sku];
    await products.updateOne({ _id: p._id }, { $set: { documents: docsFor(sku, p.brandInfo.name), 'maintenance.iconIds': CARE_ICONS[sku], sustainabilityImpact: { co2Avoided, waterSaved, energySaved, items: [] }, is_deleted: false, updatedAt: new Date() }, $unset: { cutoutImage: '' } });
  }
  console.log('completed', KEEP.length);

  // 4. Everything else hidden (kept in the database).
  const r = await products.updateMany({ 'brandInfo.name': { $in: ['Maison Aurèle', 'Vellacorte', 'Ashcombe & Rhys'] }, skuStyleNumber: { $nin: KEEP }, is_deleted: { $ne: true } }, { $set: { is_deleted: true, hiddenCurated: true } });
  const r2 = await products.updateMany({ is_deleted: { $ne: true }, skuStyleNumber: { $nin: KEEP } }, { $set: { is_deleted: true, hiddenCurated: true } });
  await db.collection('brands').updateMany({ name: 'Ashcombe & Rhys' }, { $set: { hidden: true } });
  console.log('hidden', r.modifiedCount + r2.modifiedCount);

  // 5. Codes and 60 days of EU shopper scans for the new pieces.
  for (const { doc, gtin, index } of created) {
    for (let q = 1; q <= 40; q++) {
      await QRcode.create({ product_id: doc._id, company_id: aurele._id, qrcode_id: q });
      await resolvePmc({ product_id: doc._id, company_id: aurele._id, qrcode_id: q, source_type: 'qr', raw_value: buildPublicProductUrl(doc._id, q) });
    }
    await ProductIdentifier.create({ product_id: doc._id, company_id: aurele._id, source_type: 'barcode', raw_value: gtin, gtin, note: 'Care label (EAN-13)' });
    for (let q = 1; q <= 5; q++) {
      const link = buildDigitalLinkUrl(`0${gtin}`, q);
      await ProductIdentifier.create({ product_id: doc._id, company_id: aurele._id, source_type: 'gs1dl', raw_value: link, gtin: `0${gtin}`, note: `Item #${q}` });
      await resolvePmc({ product_id: doc._id, company_id: aurele._id, qrcode_id: q, source_type: 'gs1dl', raw_value: link });
    }
    for (let q = 1; q <= 12; q++) {
      const epc = `30340F${(0x4D00 + index).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
      await ProductIdentifier.create({ product_id: doc._id, company_id: aurele._id, source_type: 'rfid', raw_value: epc, gtin: '', note: `Item #${q}` });
      await resolvePmc({ product_id: doc._id, company_id: aurele._id, qrcode_id: q, source_type: 'rfid', raw_value: epc });
    }
    await Product.updateOne({ _id: doc._id }, { $set: { total_minted_amount: 40, printed_amount: 16, 'identifier_printed_amounts.rfid': 12, 'identifier_printed_amounts.gs1dl': 5, 'identifier_printed_amounts.barcode': 1 } });
    await ProductHolding.create({ product_id: doc._id, owner: { kind: 'Company', id: aurele._id, email: '', name: 'Maison Aurèle' }, quantity: 40 });
    const pmcCode = {};
    for (const pm of await PMC.find({ product_id: doc._id, qrcode_id: { $ne: null } }).select('qrcode_id pmc_code').lean()) pmcCode[pm.qrcode_id] = pm.pmc_code;
    const docs = [];
    const now = Date.now();
    for (let i = 0; i < 90; i++) {
      const q = 1 + Math.floor(rnd() * 40);
      const when = now - Math.floor(Math.pow(rnd(), 1.7) * 60) * 86400000 - Math.floor(rnd() * 86400000 * 0.9);
      const [country, region, city, lat, lon] = weighted(EU_CITIES.map((c) => [c, c[5]]));
      docs.push({ product_id: doc._id, qrcode_id: q, encrypt_data: buildPublicProductUrl(doc._id, q), user_id: weighted([[SHOPPER, 14], [pick(OTHER_USERS), 18], [null, 68]]), scanned_at: new Date(when), createdAt: new Date(when), updatedAt: new Date(when), source: rnd() < 0.85 ? 'scan' : 'visit', ip: '', location: { country, region, city, latitude: +(lat + (rnd() - 0.5) * 0.08).toFixed(4), longitude: +(lon + (rnd() - 0.5) * 0.08).toFixed(4), source: 'gps' }, security_verified: null, security_qrcode_id: null, pmc_code: pmcCode[q] || '', identifier_type: 'qr' });
    }
    await ScanRecord.insertMany(docs);
    console.log('codes and scans', doc.name);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
