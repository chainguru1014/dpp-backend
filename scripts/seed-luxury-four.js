/* eslint-disable no-console */
// Two more houses and four more pieces (client 2026-12-08), as the six:
// studio shoots on plain backdrops (Pexels, free licence; sources in
// seed-luxury-four-sources.txt), complete passports, EU places only.
//  - Linde & Vey (Copenhagen): Ivory Silk Charmeuse Shirt, Olive Wide-Leg Trousers.
//  - Nerovanta (Florence): Black Leather Corset Top, Broderie-Hem White Shirt.
//  New categories: Shirts & blouses, Trousers, Tops.
// Files must already be in dist/uploads (lx-{silk-shirt,olive-trousers,
// corset-top,broderie-shirt}-*.jpg, brand-{linde,nerovanta}-{logo.png,cover.jpg},
// doc-<sku>-*.pdf). Re-running skips what exists; a backup is written first.
//   node scripts/seed-luxury-four.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const D = (p) => require(path.join(__dirname, '..', 'dist', p));
const Product = D('models/productModel');
const Company = D('models/companyModel');
const Brand = D('models/brandModel');
const QRcode = D('models/qrcodeModel');
const ProductIdentifier = D('models/productIdentifierModel');
const ScanRecord = D('models/scanRecordModel');
const PMC = D('models/pmcModel');
const ProductHolding = D('models/productHoldingModel');
const { resolvePmc } = D('services/pmcService');
const { buildPublicProductUrl, buildDigitalLinkUrl } = D('utils/publicUrl');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const SHOPPER = '6ad4f28e6f830fd6de197084';
const OTHER_USERS = ['6ae1d1e50f3c4bb3b24a7765', '6aeae05900aac9be0ebc114d', '6ae9bd6200aac9be0ebc0bed'];
const EU_CITIES = [['Denmark', 'Capital Region', 'Copenhagen', 55.68, 12.57, 8], ['Germany', 'Berlin', 'Berlin', 52.52, 13.40, 10], ['Germany', 'Bavaria', 'Munich', 48.14, 11.58, 6], ['France', 'Île-de-France', 'Paris', 48.86, 2.35, 10], ['Italy', 'Tuscany', 'Florence', 43.77, 11.26, 6], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 8], ['Netherlands', 'North Holland', 'Amsterdam', 52.37, 4.90, 6], ['Sweden', 'Stockholm', 'Stockholm', 59.33, 18.07, 4], ['Spain', 'Catalonia', 'Barcelona', 41.39, 2.17, 5], ['Austria', 'Vienna', 'Vienna', 48.21, 16.37, 3]];
let seed = 20261210;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };
const range = (slug, n) => Array.from({ length: n }, (_, i) => `lx-${slug}-${i + 1}.jpg`);
const INT = (stock) => ['XS', 'S', 'M', 'L', 'XL'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 5 - (stock[i] || 0)) }));

const HOUSES = {
  linde: { email: 'atelier@linde-vey-demo.example', name: 'Linde & Vey ApS', title: 'Copenhagen ready-to-wear house', brand: { name: 'Linde & Vey', detail: 'Quiet, precise ready-to-wear in silk, lyocell and linen, cut in Copenhagen', tagline: 'Atelier · København', logoUrl: 'brand-linde-logo.png', coverUrl: 'brand-linde-cover.jpg' },
    steps: [['Copenhagen Atelier', 'finalInspection'], ['Copenhagen Atelier', 'packing'], ['Copenhagen DC', 'shipping'], ['Frankfurt DC', 'receiving'], ['Munich Boutique', 'storeReceipt'], ['Copenhagen Repair Studio', 'returnCheck']],
    service: { email: 'service@linde-vey-demo.example', phone: '+45 00 00 20 12' } },
  nerovanta: { email: 'atelier@nerovanta-demo.example', name: 'Nerovanta S.r.l.', title: 'Florentine leather and shirt maker', brand: { name: 'Nerovanta', detail: 'Leather and shirting made by hand in Florence, with a dark, romantic eye', tagline: 'Atelier · Firenze', logoUrl: 'brand-nerovanta-logo.png', coverUrl: 'brand-nerovanta-cover.jpg' },
    steps: [['Florence Atelier', 'finalInspection'], ['Florence Atelier', 'packing'], ['Florence DC', 'shipping'], ['Frankfurt DC', 'receiving'], ['Amsterdam Boutique', 'storeReceipt'], ['Florence Repair Atelier', 'returnCheck']],
    service: { email: 'service@nerovanta-demo.example', phone: '+39 055 000 2019' } },
};
const svc = (co, house, o) => ({ enabled: true, summary: o.summary, steps: o.steps, partnerName: `${house} ${o.partner}`, url: '', email: co.service.email, phone: co.service.phone, cost: o.cost, time: o.time, note: o.note || '', acceptRequests: true });
const CIRC = (co) => {
  const h = co.brand.name;
  return {
    repair: svc(co, h, { partner: 'Atelier', summary: 'Mending, new buttons and alterations by the hands that made it, so the piece lasts for years.', steps: ['Send a repair request here and tell us what needs doing.', 'We reply within 2 working days with a quote and a prepaid box.', 'Our atelier repairs or alters the piece by hand.', 'It comes back pressed, in its garment bag.'], cost: 'Alterations from €60', time: '2–3 weeks', note: 'Every repair is recorded in the passport.' }),
    resell: svc(co, h, { partner: 'Pre-Owned', summary: 'Resell it as Certified Pre-Owned: the passport proves it is genuine and shows its history.', steps: ['Send a resale request and describe the condition.', 'We inspect, clean and press it and suggest a fair price.', 'It is listed with its passport; ownership moves to the buyer.', 'You are paid once the buyer confirms receipt.'], cost: 'Up to 60% of the sale price', time: 'Paid within 5 days of the sale' }),
    rent: svc(co, h, { partner: 'Rental', summary: 'Rent it for an occasion or a season; cleaned and checked between every wear.', steps: ['Send a rental request with your dates and size.', 'We confirm within 1 working day.', 'It arrives cleaned and pressed two days before your date.', 'Send it back in the same box.'], cost: 'From 8% of the price per week', time: '4 days to 4 weeks' }),
    recycle: svc(co, h, { partner: 'take-back', summary: 'At the end of its life we take it back: fibres are sorted and recycled, trims separately.', steps: ['Send a take-back request.', 'Bring it to a boutique or post it with our prepaid label.', 'Fibres, linings and trims are separated and recycled.', 'You receive a voucher for your next piece.'], cost: '€60 voucher', time: 'Any boutique or by post' }),
  };
};
const OEKO = { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' };
const LWG = { title: 'Leather Working Group — Gold', issuer: 'Leather Working Group', content: 'The tannery meets the highest LWG rating for water, energy and chemical management.', validUntil: '2027-09-30' };
const EUFLOWER = { title: 'EU Ecolabel (textiles)', issuer: 'European Commission', content: 'Fibres, dyeing and finishing meet the EU Ecolabel criteria for textile products.', validUntil: '2027-12-31' };
const GOTS = { title: 'Global Organic Textile Standard (GOTS)', issuer: 'Global Standard gGmbH', content: 'The cotton is certified organic from field to finished fabric.', validUntil: '2027-05-31' };

const P = [
  { house: 'linde', slug: 'silk-shirt', n: 12, sku: 'LDV-SH-IV01', cat: 'shirts', name: 'Ivory Silk Charmeuse Shirt', model: 'Mulberry silk charmeuse · relaxed fit', type: "Women's shirt", color: 'Ivory', colorHex: '#f1ece2', price: 690, date: '2026-10-12',
    detail: '100% mulberry silk charmeuse\nRelaxed fit with dropped shoulders\nMother-of-pearl buttons\nFrench seams throughout',
    about: 'A relaxed shirt in fluid ivory silk charmeuse, cut in our Copenhagen atelier and finished with French seams and mother-of-pearl buttons. Woven in Como; its Digital Product Passport records the mill, every repair and every owner.',
    facts: { material: '100% mulberry silk', fit: 'Relaxed — take your usual size', wash: 'Dry clean or hand wash cold', durability: 'Re-buttoning and mending in our atelier' },
    materials: [['Mulberry silk charmeuse', 97, 'Como, Italy', 'Seteria Lariana'], ['Mother-of-pearl buttons', 3, 'Lombardy, Italy', 'Bottonificio Lombardo']], from: 'Copenhagen, Denmark', km: 820, co2p: '9 kg CO₂e',
    certs: [OEKO], icons: ['wash_hand', 'bleach_no', 'tumble_dry_no', 'dry_flat', 'iron_low'], care: { description: 'Dry clean, or hand wash cold with silk detergent. Dry flat in the shade.', tips: ['Hand wash cold with silk detergent', 'Dry flat, away from direct sun', 'Iron on low from the inside', 'Keep away from perfume and deodorant'] },
    impact: ['2.1 kg CO₂e', '540 litres', '6 kWh (renewable power)'] },
  { house: 'linde', slug: 'olive-trousers', n: 9, sku: 'LDV-TR-OL02', cat: 'trousers', name: 'Olive Wide-Leg Trousers', model: 'Lyocell and linen · high waist, wide leg', type: "Women's trousers", color: 'Olive', colorHex: '#5b6b45', price: 420, date: '2026-10-25',
    detail: 'Tencel lyocell and linen\nHigh waist, wide leg, full length\nDrawstring waist, side pockets\nOrganic cotton waistband',
    about: 'Fluid wide-leg trousers in olive lyocell and linen that fall straight and move with you. The lyocell is made in Austria from certified wood in a closed loop; the linen is grown in Normandy.',
    facts: { material: '68% lyocell, 32% linen', fit: 'High waist, wide leg', wash: 'Machine wash cold, gentle', durability: 'Hems and waistbands renewed in our atelier' },
    materials: [['Tencel lyocell', 68, 'Lenzing, Austria', 'Lenzing fibre mill'], ['Linen', 30, 'Normandy, France', 'Normandy flax cooperative'], ['Organic cotton waistband', 2, 'Thessaly, Greece', 'Thessaly cotton growers']], from: 'Copenhagen, Denmark', km: 820, co2p: '6 kg CO₂e',
    certs: [EUFLOWER, OEKO], icons: ['wash_30', 'bleach_no', 'tumble_dry_no', 'dry_line', 'iron_med'], care: { description: 'Machine wash cold on a gentle cycle; line dry.', tips: ['Machine wash 30 °C, gentle cycle', 'Line dry; do not tumble dry', 'Iron on medium while slightly damp', 'Wash inside out to keep the colour'] },
    impact: ['3.4 kg CO₂e (closed-loop lyocell)', '1,900 litres', '7 kWh (renewable power)'] },
  { house: 'nerovanta', slug: 'corset-top', n: 12, sku: 'NRV-TP-BK01', cat: 'tops', name: 'Black Leather Corset Top', model: 'Nappa lambskin · boned, lace-up back', type: "Women's top", color: 'Black', colorHex: '#141414', price: 1450, date: '2026-10-08',
    detail: 'Supple nappa lambskin\nBoned bodice, adjustable straps\nLace-up back, hidden side zip\nSilk lining',
    about: 'A boned corset top in supple black nappa lambskin, lined in silk and laced at the back. Cut and stitched by hand in Florence from chrome-free leather tanned in Santa Croce sull’Arno.',
    facts: { material: '88% lambskin; silk lining', fit: 'Close fit — laces to fit', wash: 'Leather specialist only', durability: 'Re-conditioned in our atelier' },
    materials: [['Nappa lambskin, chrome-free tanned', 88, 'Santa Croce sull’Arno, Italy', 'Conceria Arno (tannery)'], ['Silk lining', 9, 'Como, Italy', 'Seteria Lariana'], ['Boning and hooks', 3, 'Florence, Italy', 'Nerovanta atelier']], from: 'Florence, Italy', km: 1050, co2p: '12 kg CO₂e',
    certs: [LWG], icons: ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_no', 'dry_clean_no'], care: { description: 'Wipe with a soft dry cloth; condition twice a year.', tips: ['Wipe with a soft dry cloth', 'Condition the leather twice a year', 'Store flat in its dust bag', 'Leather specialist for stains'] },
    impact: ['3.2 kg CO₂e (chrome-free tanning)', '1,600 litres (closed-loop tannery)', '9 kWh'] },
  { house: 'nerovanta', slug: 'broderie-shirt', n: 12, sku: 'NRV-SH-WH02', cat: 'shirts', name: 'Broderie-Hem White Shirt', model: 'Cotton poplin · broderie anglaise hem', type: "Women's long shirt", color: 'White', colorHex: '#f7f7f5', price: 590, date: '2026-10-30',
    detail: 'Crisp organic cotton poplin\nLong, relaxed cut with a broderie anglaise hem\nMother-of-pearl buttons\nFrench seams',
    about: 'A long white shirt in crisp organic cotton poplin, finished with a deep broderie anglaise hem embroidered in Calais. Wear it open over trousers or alone as a shirt dress.',
    facts: { material: '100% organic cotton', fit: 'Relaxed, long', wash: 'Machine wash 30 °C', durability: 'Mending and re-buttoning in our atelier' },
    materials: [['Organic cotton poplin', 90, 'Guimarães, Portugal', 'Tecelagem do Minho'], ['Cotton broderie anglaise', 10, 'Calais, France', 'Calais embroidery works']], from: 'Florence, Italy', km: 1050, co2p: '5 kg CO₂e',
    certs: [GOTS, OEKO], icons: ['wash_30', 'bleach_no', 'tumble_dry_low', 'iron_med', 'dry_clean_P'], care: { description: 'Machine wash 30 °C; hang to dry; iron on medium.', tips: ['Machine wash 30 °C with like colours', 'Hang to dry', 'Iron the broderie from the inside', 'Do not bleach'] },
    impact: ['1.8 kg CO₂e (organic cotton)', '2,400 litres', '4 kWh (renewable power)'] },
];
const CATS = [['shirts', 'Shirts & blouses', 'SHT'], ['trousers', 'Trousers', 'TRS'], ['tops', 'Tops', 'TOP']];
const docsFor = (sku, house) => [
  { title: 'Care and repair guide', kind: 'care-guide', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-care-guide.pdf`, note: 'Everyday care, storage and repairs' },
  { title: 'Product safety information', kind: 'safety', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-safety.pdf`, note: 'Manufacturer, use and contact (GPSR)' },
  { title: 'Fibre composition statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-composition.pdf`, note: 'Fibres and percentages (EU 1007/2011)' },
];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const backup = {};
  for (const c of ['companies', 'brands', 'platformsettings']) backup[c] = await db.collection(c).find({}).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-seed-luxury-four.json`;
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log('backup', file);

  const need = [...P.flatMap((d) => [...range(d.slug, d.n), ...docsFor(d.sku, '').map((x) => x.fileUrl)]), ...Object.values(HOUSES).flatMap((h) => [h.brand.logoUrl, h.brand.coverUrl])];
  const missing = need.filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing', missing.slice(0, 5)); process.exit(1); }

  const settings = await db.collection('platformsettings').findOne({ key: 'itemCategories' });
  if (settings) {
    const have = new Set((settings.itemCategories || []).map((c) => c.key));
    const add = CATS.filter(([k]) => !have.has(k)).map(([key, label, skuPrefix]) => ({ key, label, skuPrefix }));
    if (add.length) await db.collection('platformsettings').updateOne({ _id: settings._id }, { $push: { itemCategories: { $each: add } } });
    console.log('categories added', add.length);
  }

  const ids = {};
  for (const [key, h] of Object.entries(HOUSES)) {
    let co = await Company.findOne({ email: h.email });
    if (!co) {
      co = await Company.create({ name: h.name, email: h.email, role: 'company', title: h.title, companyType: 'apparelTextiles', isVerified: true, emailVerified: true, profileCompleted: true, allowedEmailDomains: [], processSteps: h.steps.map(([entity, type]) => ({ entity, type })), brand: { name: h.brand.name, detail: h.brand.detail, websiteUrl: '', logoUrl: h.brand.logoUrl, coverUrl: h.brand.coverUrl } });
      console.log('company', h.name);
    }
    ids[key] = co._id;
    await Brand.updateOne({ company_id: co._id, nameKey: h.brand.name.toLowerCase() }, { $set: { name: h.brand.name, detail: h.brand.detail, tagline: h.brand.tagline, websiteUrl: '', logoUrl: h.brand.logoUrl, coverUrl: h.brand.coverUrl, hidden: false } }, { upsert: true });
  }

  for (const [i, d] of P.entries()) {
    const h = HOUSES[d.house];
    const companyId = ids[d.house];
    if (await Product.findOne({ skuStyleNumber: d.sku })) { console.log('exists', d.name); continue; }
    const gtin = ean13(`4560474${String(100 + i).padStart(5, '0')}`);
    const co2t = `${(d.km * 0.0002).toFixed(2)} kg CO₂e`;
    const [co2Avoided, waterSaved, energySaved] = d.impact;
    const prod = await Product.create({
      company_id: companyId, current_owner: { kind: 'Company', id: companyId },
      name: d.name, model: d.model, detail: d.detail, aboutProduct: d.about, productType: d.type, color: d.color, colorHex: d.colorHex,
      size: 'XS / S / M / L / XL', sizes: INT([1, 3, 4, 3, 1]), sizeSystem: 'INT', manufactureDate: d.date, warrantyStatus: 'Active', warrantyValidYears: 2,
      detailFacts: { ...d.facts, traceableIdentity: 'Traceable' }, itemCategory: d.cat, skuStyleNumber: d.sku, gtin: `0${gtin}`, gs1DigitalLink: true,
      brandInfo: { name: h.brand.name, detail: h.brand.detail, websiteUrl: '', logoUrl: h.brand.logoUrl, coverUrl: h.brand.coverUrl },
      price: d.price, currency: 'EUR', purchaseUrl: '', certifications: d.certs, images: range(d.slug, d.n), files: [], videos: [], documents: docsFor(d.sku, h.brand.name),
      warrantyAndGuarantee: { images: [], files: [], videos: [], warranty: { period: 2, unit: 0, notime: false, lifetime: false }, guarantee: { period: 0, unit: 0, notime: false, lifetime: false } },
      materialSize: { size: 'XS / S / M / L / XL', materials: d.materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })) },
      maintenance: { iconIds: d.icons, ...d.care }, disposal: { repairUrl: '', reuseUrl: '', rentalUrl: '', disposeUrl: '' }, circularity: CIRC(h),
      traceabilityEsg: { madeIn: d.from, originCountry: d.from.split(', ').pop(), materialOrigins: d.materials.map(([m, , country, companyName]) => ({ material: m, country, companyName, icon: '' })), shippingLog: `Shipped from ${d.from} to Frankfurt, Germany`, distance: `${d.km.toLocaleString('en-US')} km`, co2Production: d.co2p, co2Transportation: co2t, route: { origin: d.from, destination: 'Frankfurt, Germany', mode: 'Road', emissions: co2t } },
      sustainabilityImpact: { co2Avoided, waterSaved, energySaved, items: [] }, tabVideos: { materials: [], care: [], dispose: [], traceability: [], warranty: [] },
      total_minted_amount: 0, printed_amount: 0,
    });
    console.log('product', d.name, String(prod._id));
    for (let q = 1; q <= 40; q++) {
      await QRcode.create({ product_id: prod._id, company_id: companyId, qrcode_id: q });
      await resolvePmc({ product_id: prod._id, company_id: companyId, qrcode_id: q, source_type: 'qr', raw_value: buildPublicProductUrl(prod._id, q) });
    }
    await ProductIdentifier.create({ product_id: prod._id, company_id: companyId, source_type: 'barcode', raw_value: gtin, gtin, note: 'Care label (EAN-13)' });
    for (let q = 1; q <= 5; q++) {
      const link = buildDigitalLinkUrl(`0${gtin}`, q);
      await ProductIdentifier.create({ product_id: prod._id, company_id: companyId, source_type: 'gs1dl', raw_value: link, gtin: `0${gtin}`, note: `Item #${q}` });
      await resolvePmc({ product_id: prod._id, company_id: companyId, qrcode_id: q, source_type: 'gs1dl', raw_value: link });
    }
    for (let q = 1; q <= 12; q++) {
      const epc = `30340F${(0x4E00 + i).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
      await ProductIdentifier.create({ product_id: prod._id, company_id: companyId, source_type: 'rfid', raw_value: epc, gtin: '', note: `Item #${q}` });
      await resolvePmc({ product_id: prod._id, company_id: companyId, qrcode_id: q, source_type: 'rfid', raw_value: epc });
    }
    await Product.updateOne({ _id: prod._id }, { $set: { total_minted_amount: 40, printed_amount: 16, 'identifier_printed_amounts.rfid': 12, 'identifier_printed_amounts.gs1dl': 5, 'identifier_printed_amounts.barcode': 1 } });
    await ProductHolding.create({ product_id: prod._id, owner: { kind: 'Company', id: companyId, email: '', name: h.brand.name }, quantity: 40 });
    const pmcCode = {};
    for (const pm of await PMC.find({ product_id: prod._id, qrcode_id: { $ne: null } }).select('qrcode_id pmc_code').lean()) pmcCode[pm.qrcode_id] = pm.pmc_code;
    const docs = [];
    const now = Date.now();
    for (let k = 0; k < 85; k++) {
      const q = 1 + Math.floor(rnd() * 40);
      const when = now - Math.floor(Math.pow(rnd(), 1.7) * 60) * 86400000 - Math.floor(rnd() * 86400000 * 0.9);
      const [country, region, city, lat, lon] = weighted(EU_CITIES.map((c) => [c, c[5]]));
      docs.push({ product_id: prod._id, qrcode_id: q, encrypt_data: buildPublicProductUrl(prod._id, q), user_id: weighted([[SHOPPER, 14], [pick(OTHER_USERS), 18], [null, 68]]), scanned_at: new Date(when), createdAt: new Date(when), updatedAt: new Date(when), source: rnd() < 0.85 ? 'scan' : 'visit', ip: '', location: { country, region, city, latitude: +(lat + (rnd() - 0.5) * 0.08).toFixed(4), longitude: +(lon + (rnd() - 0.5) * 0.08).toFixed(4), source: 'gps' }, security_verified: null, security_qrcode_id: null, pmc_code: pmcCode[q] || '', identifier_type: 'qr' });
    }
    await ScanRecord.insertMany(docs);
    console.log('codes and scans', d.name);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
