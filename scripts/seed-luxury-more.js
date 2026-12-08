/* eslint-disable no-console */
// More pieces, one backdrop, and videos (client 2026-12-08):
//  - six more pieces so every category has at least two: Sand Gabardine
//    Trench Coat and Taupe Mohair Sweater (Maison Aurèle), Ivory Wool Longline
//    Blazer and Black Nappa Leather Shorts (Vellacorte), Blush Silk
//    Funnel-Neck Blouse (Linde & Vey), Black Wool Crepe Flared Trousers
//    (Nerovanta). Studio shoots from Pexels (free licence; sources in
//    seed-luxury-more-sources.txt), complete passports, EU places only.
//  - every live piece's photos on one clean backdrop (#F5F3EF): the model and
//    garment as shot, only the backdrop changed (bg-<slug>-<n>.jpg).
//  - each category's picture on a warm backdrop (#EDE6DC): cat-<key>.jpg,
//    stored as cutoutImage on the category's pieces (the Products page tile).
//  - three showcase videos per piece (vid-<slug>-{1,2,3}.mp4 + .jpg posters),
//    made only from the piece's own photos: lookbook, details, silhouette.
// Files must already be in dist/uploads. A backup of every touched product
// is written first.
//   node scripts/seed-luxury-more.js
//   node scripts/seed-luxury-more.js --restore <backup.json>   (old photos back, no videos, new pieces hidden)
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
const SHOPPER = '6ad4f28e6f830fd6de197084';
const OTHER_USERS = ['6ae1d1e50f3c4bb3b24a7765', '6aeae05900aac9be0ebc114d', '6ae9bd6200aac9be0ebc0bed'];
const EU_CITIES = [['France', 'Île-de-France', 'Paris', 48.86, 2.35, 10], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 9], ['Germany', 'Berlin', 'Berlin', 52.52, 13.40, 9], ['Germany', 'Bavaria', 'Munich', 48.14, 11.58, 6], ['Denmark', 'Capital Region', 'Copenhagen', 55.68, 12.57, 5], ['Italy', 'Tuscany', 'Florence', 43.77, 11.26, 5], ['Netherlands', 'North Holland', 'Amsterdam', 52.37, 4.90, 6], ['Spain', 'Madrid', 'Madrid', 40.42, -3.70, 5], ['Belgium', 'Brussels', 'Brussels', 50.85, 4.35, 3], ['Austria', 'Vienna', 'Vienna', 48.21, 16.37, 3]];
let seed = 20261211;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };
const INT = (stock) => ['XS', 'S', 'M', 'L', 'XL'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 5 - (stock[i] || 0)) }));

const AURELE = '6b1824423cfc7ed0345ea110';
const VELLACORTE = '6b1824423cfc7ed0345ea11a';
const LINDE = '6b184c7b88f4d8ebc0ac097f';
const NEROVANTA = '6b184c7b88f4d8ebc0ac0989';

// Every live piece: SKU -> photo slug (bg-<slug>-<n>.jpg, n photos).
const SLUGS = {
  'VLC-LJ-BK01': 'leather-biker', 'VLC-EV-SV02': 'silver-gown', 'VLC-TX-BK03': 'dinner-jacket', 'ASR-DR-GR02': 'green-collar-dress',
  'AUR-CT-GR04': 'grey-coat', 'AUR-KN-OT05': 'oat-knit', 'LDV-SH-IV01': 'silk-shirt', 'LDV-TR-OL02': 'olive-trousers',
  'NRV-TP-BK01': 'corset-top', 'NRV-SH-WH02': 'broderie-shirt',
  'AUR-CT-SD06': 'sand-trench', 'AUR-KN-TP07': 'taupe-mohair', 'VLC-TX-IV04': 'ivory-blazer', 'VLC-LJ-BK05': 'leather-shorts',
  'NRV-TR-BK03': 'black-flares', 'LDV-TP-BL03': 'blush-blouse',
};
const VIDEO_TEXT = ['The look, in the studio', 'Up close: fabric and finish', 'The silhouette, collar to hem'];
const CATEGORIES = ['outerwear', 'knitwear', 'tailoring', 'leather', 'dresses', 'shirts', 'trousers', 'tops'];

const OEKO = { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' };
const LWG = { title: 'Leather Working Group — Gold', issuer: 'Leather Working Group', content: 'The tannery meets the highest LWG rating for water, energy and chemical management.', validUntil: '2027-09-30' };
const RWS = { title: 'Responsible Wool Standard (RWS)', issuer: 'Textile Exchange', content: 'The wool comes from farms that care for their animals and their land.', validUntil: '2027-06-30' };
const RMS = { title: 'Responsible Mohair Standard (RMS)', issuer: 'Textile Exchange', content: 'The mohair comes from certified farms with high animal-welfare standards.', validUntil: '2027-04-30' };
const GOTS = { title: 'Global Organic Textile Standard (GOTS)', issuer: 'Global Standard gGmbH', content: 'The cotton is certified organic from field to finished fabric.', validUntil: '2027-05-31' };

const P = [
  { company: AURELE, sku: 'AUR-CT-SD06', cat: 'outerwear', name: 'Sand Gabardine Trench Coat', model: 'Cotton gabardine · belted, storm flap', type: "Women's trench coat", color: 'Sand', colorHex: '#cdb89a', price: 2450, date: '2026-09-18',
    detail: 'Tightly woven organic cotton gabardine\nDouble-breasted, belted, with storm flap and epaulettes\nHorn buttons\nFully lined in cupro',
    about: 'A classic trench in sand cotton gabardine, double-breasted and belted, cut and finished in our Paris atelier. The gabardine is woven in Biella; its Digital Product Passport records the mill, every repair and every owner.',
    facts: { material: '100% organic cotton gabardine', fit: 'Relaxed — take your usual size', wash: 'Dry clean only', durability: 'Re-proofing and repairs in our atelier' },
    materials: [['Organic cotton gabardine', 86, 'Biella, Italy', 'Lanificio Biellese'], ['Cupro lining', 11, 'Como, Italy', 'Seteria Lariana'], ['Horn buttons', 3, 'Lombardy, Italy', 'Bottonificio Lombardo']], from: 'Paris, France', km: 570, co2p: '14 kg CO₂e',
    certs: [GOTS, OEKO], icons: ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_med', 'dry_clean_P'], care: { description: 'Dry clean only. Brush after wear and hang on a broad hanger.', tips: ['Dry clean only', 'Brush after wear', 'Hang on a broad, shaped hanger', 'Re-proof once a season in our atelier'] },
    impact: ['4.6 kg CO₂e (organic cotton)', '2,900 litres', '12 kWh (renewable power)'] },
  { company: AURELE, sku: 'AUR-KN-TP07', cat: 'knitwear', name: 'Taupe Mohair Crew-Neck Sweater', model: 'Kid mohair and silk · relaxed crew neck', type: "Women's sweater", color: 'Taupe', colorHex: '#a8968a', price: 980, date: '2026-10-04',
    detail: 'Brushed kid mohair and silk\nRelaxed fit, dropped shoulders\nRibbed crew neck, cuffs and hem\nHand-linked seams',
    about: 'A soft, airy crew-neck in brushed kid mohair and silk, knitted in Prato and hand-linked at every seam. Light enough to layer, warm enough to wear alone.',
    facts: { material: '72% kid mohair, 28% silk', fit: 'Relaxed, slightly cropped', wash: 'Hand wash cold or dry clean', durability: 'Re-linking and darning in our atelier' },
    materials: [['Kid mohair', 72, 'Prato, Italy', 'Filatura di Prato'], ['Silk', 28, 'Como, Italy', 'Seteria Lariana']], from: 'Prato, Italy', km: 810, co2p: '8 kg CO₂e',
    certs: [RMS, OEKO], icons: ['wash_hand', 'bleach_no', 'tumble_dry_no', 'dry_flat', 'iron_no'], care: { description: 'Hand wash cold with wool detergent, or dry clean. Dry flat.', tips: ['Hand wash cold with wool detergent', 'Dry flat on a towel', 'Brush gently to lift the pile', 'Fold, never hang'] },
    impact: ['3.8 kg CO₂e', '1,100 litres', '7 kWh (renewable power)'] },
  { company: VELLACORTE, sku: 'VLC-TX-IV04', cat: 'tailoring', name: 'Ivory Wool Longline Blazer', model: 'Virgin wool crepe · longline, single button', type: "Women's blazer", color: 'Ivory', colorHex: '#e9e1d3', price: 2650, date: '2026-09-27',
    detail: 'Virgin wool crepe\nLongline, single-button, peak lapels\nHalf-canvassed, hand-set sleeves\nSilk-blend lining',
    about: 'A longline blazer in ivory wool crepe, half-canvassed and finished by hand in our Milan atelier. It falls past the hip and is cut to wear open or closed.',
    facts: { material: '100% virgin wool; silk-blend lining', fit: 'Relaxed, longline', wash: 'Dry clean only', durability: 'Alterations and re-pressing in our atelier' },
    materials: [['Virgin wool crepe', 88, 'Biella, Italy', 'Lanificio Biellese'], ['Silk-blend lining', 10, 'Como, Italy', 'Seteria Lariana'], ['Horn button', 2, 'Lombardy, Italy', 'Bottonificio Lombardo']], from: 'Milan, Italy', km: 520, co2p: '11 kg CO₂e',
    certs: [RWS, OEKO], icons: ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_low', 'dry_clean_P'], care: { description: 'Dry clean only. Steam to refresh between wears.', tips: ['Dry clean only', 'Steam to refresh', 'Hang on a shaped hanger', 'Rest a day between wears'] },
    impact: ['3.4 kg CO₂e', '920 litres', '10 kWh (renewable power)'] },
  { company: VELLACORTE, sku: 'VLC-LJ-BK05', cat: 'leather', name: 'Black Nappa Leather Shorts', model: 'Nappa lambskin · high waist, pleated', type: "Women's shorts", color: 'Black', colorHex: '#141414', price: 1350, date: '2026-10-15',
    detail: 'Supple nappa lambskin\nHigh waist with front pleats\nSlanted pockets, hidden hook and zip\nSilk lining',
    about: 'High-waisted shorts in supple black nappa lambskin with soft front pleats, lined in silk. Cut and stitched in Milan from chrome-free leather tanned in Santa Croce sull’Arno.',
    facts: { material: '92% lambskin; silk lining', fit: 'High waist, relaxed leg', wash: 'Leather specialist only', durability: 'Re-conditioned in our atelier' },
    materials: [['Nappa lambskin, chrome-free tanned', 92, 'Santa Croce sull’Arno, Italy', 'Conceria Arno (tannery)'], ['Silk lining', 8, 'Como, Italy', 'Seteria Lariana']], from: 'Milan, Italy', km: 520, co2p: '10 kg CO₂e',
    certs: [LWG], icons: ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_no', 'dry_clean_no'], care: { description: 'Wipe with a soft dry cloth; condition twice a year.', tips: ['Wipe with a soft dry cloth', 'Condition the leather twice a year', 'Store flat in its dust bag', 'Leather specialist for stains'] },
    impact: ['2.9 kg CO₂e (chrome-free tanning)', '1,400 litres (closed-loop tannery)', '8 kWh'] },
  { company: NEROVANTA, sku: 'NRV-TR-BK03', cat: 'trousers', name: 'Black Wool Crepe Flared Trousers', model: 'Wool crepe · high waist, flared leg', type: "Women's trousers", color: 'Black', colorHex: '#121212', price: 690, date: '2026-10-22',
    detail: 'Fluid wool crepe\nHigh waist, long flared leg\nPressed front crease\nSilk-blend waistband lining',
    about: 'Long, high-waisted trousers in fluid black wool crepe that flare from the knee, with a pressed crease. Made in Florence; the crepe is woven in Biella.',
    facts: { material: '96% wool, 4% elastane', fit: 'High waist, flared', wash: 'Dry clean', durability: 'Hems and waistbands renewed in our atelier' },
    materials: [['Wool crepe', 96, 'Biella, Italy', 'Lanificio Biellese'], ['Elastane', 4, 'Lombardy, Italy', 'Lombardy yarn works']], from: 'Florence, Italy', km: 1050, co2p: '7 kg CO₂e',
    certs: [RWS], icons: ['wash_no', 'bleach_no', 'tumble_dry_no', 'iron_med', 'dry_clean_P'], care: { description: 'Dry clean. Steam the crease between wears.', tips: ['Dry clean only', 'Steam the crease between wears', 'Hang by the hem', 'Brush after wear'] },
    impact: ['2.6 kg CO₂e', '780 litres', '6 kWh (renewable power)'] },
  { company: LINDE, sku: 'LDV-TP-BL03', cat: 'tops', name: 'Blush Silk Funnel-Neck Blouse', model: 'Silk crêpe de Chine · funnel neck, chain detail', type: "Women's blouse", color: 'Blush', colorHex: '#e8c9c0', price: 760, date: '2026-11-03',
    detail: 'Silk crêpe de Chine\nFunnel neck with gold-tone chain detail\nRelaxed body, dropped shoulders\nFrench seams',
    about: 'A relaxed blouse in blush silk crêpe de Chine with a soft funnel neck and a fine chain at the collar. Cut in our Copenhagen atelier from silk woven in Como.',
    facts: { material: '100% silk', fit: 'Relaxed — take your usual size', wash: 'Dry clean or hand wash cold', durability: 'Mending in our atelier' },
    materials: [['Silk crêpe de Chine', 96, 'Como, Italy', 'Seteria Lariana'], ['Chain detail, recycled brass', 4, 'Lombardy, Italy', 'Lombardy metal works']], from: 'Copenhagen, Denmark', km: 820, co2p: '8 kg CO₂e',
    certs: [OEKO], icons: ['wash_hand', 'bleach_no', 'tumble_dry_no', 'dry_flat', 'iron_low'], care: { description: 'Dry clean, or hand wash cold with silk detergent. Dry flat in the shade.', tips: ['Hand wash cold with silk detergent', 'Dry flat, away from direct sun', 'Iron on low from the inside', 'Keep away from perfume'] },
    impact: ['2.0 kg CO₂e', '510 litres', '5 kWh (renewable power)'] },
];
const docsFor = (sku, house) => [
  { title: 'Care and repair guide', kind: 'care-guide', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-care-guide.pdf`, note: 'Everyday care, storage and repairs' },
  { title: 'Product safety information', kind: 'safety', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-safety.pdf`, note: 'Manufacturer, use and contact (GPSR)' },
  { title: 'Fibre composition statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: `doc-${sku.toLowerCase()}-composition.pdf`, note: 'Fibres and percentages (EU 1007/2011)' },
];
const photosOf = (slug) => fs.readdirSync(UPLOADS).filter((f) => new RegExp(`^bg-${slug}-\\d+\\.jpg$`).test(f)).sort((a, b) => Number(a.match(/(\d+)\.jpg$/)[1]) - Number(b.match(/(\d+)\.jpg$/)[1]));
const videosOf = (slug) => [1, 2, 3].map((n) => ({ url: `vid-${slug}-${n}.mp4`, poster: `vid-${slug}-${n}.jpg`, description: VIDEO_TEXT[n - 1] }));

async function restore(file) {
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  const products = mongoose.connection.db.collection('products');
  for (const p of backup.products) {
    await products.updateOne({ _id: new mongoose.Types.ObjectId(p._id) }, p.cutoutImage ? { $set: { images: p.images, videos: p.videos || [], cutoutImage: p.cutoutImage } } : { $set: { images: p.images, videos: p.videos || [] }, $unset: { cutoutImage: '' } });
  }
  const r = await products.updateMany({ skuStyleNumber: { $in: P.map((d) => d.sku) } }, { $set: { is_deleted: true, hiddenMore: true } });
  console.log('restored', backup.products.length, 'hid', r.modifiedCount);
}

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');
  if (process.argv[2] === '--restore') { await restore(process.argv[3]); await mongoose.disconnect(); return; }

  const live = await products.find({ skuStyleNumber: { $in: Object.keys(SLUGS) } }).project({ images: 1, videos: 1, cutoutImage: 1, skuStyleNumber: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-seed-luxury-more.json`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ products: live.map((p) => ({ ...p, _id: String(p._id) })) }));
  console.log('backup', file);

  const need = [
    ...Object.values(SLUGS).flatMap((s) => [1, 2, 3].flatMap((n) => [`vid-${s}-${n}.mp4`, `vid-${s}-${n}.jpg`])),
    ...CATEGORIES.map((k) => `cat-${k}.jpg`),
    ...P.flatMap((d) => docsFor(d.sku, '').map((x) => x.fileUrl)),
  ];
  const missing = need.filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  for (const s of Object.values(SLUGS)) if (photosOf(s).length < 4) missing.push(`bg-${s}-*.jpg`);
  if (missing.length) { console.error('missing', missing.slice(0, 8), missing.length); process.exit(1); }

  // 1. The six new pieces.
  for (const [i, d] of P.entries()) {
    if (await Product.findOne({ skuStyleNumber: d.sku })) { await products.updateOne({ skuStyleNumber: d.sku }, { $set: { is_deleted: false }, $unset: { hiddenMore: '' } }); console.log('exists', d.name); continue; }
    const companyId = new mongoose.Types.ObjectId(d.company);
    const sibling = await products.findOne({ company_id: companyId, is_deleted: { $ne: true } });
    const brandInfo = sibling.brandInfo;
    const gtin = ean13(`4560475${String(100 + i).padStart(5, '0')}`);
    const co2t = `${(d.km * 0.0002).toFixed(2)} kg CO₂e`;
    const [co2Avoided, waterSaved, energySaved] = d.impact;
    const slug = SLUGS[d.sku];
    const prod = await Product.create({
      company_id: companyId, current_owner: { kind: 'Company', id: companyId },
      name: d.name, model: d.model, detail: d.detail, aboutProduct: d.about, productType: d.type, color: d.color, colorHex: d.colorHex,
      size: 'XS / S / M / L / XL', sizes: INT([1, 3, 4, 3, 1]), sizeSystem: 'INT', manufactureDate: d.date, warrantyStatus: 'Active', warrantyValidYears: 2,
      detailFacts: { ...d.facts, traceableIdentity: 'Traceable' }, itemCategory: d.cat, skuStyleNumber: d.sku, gtin: `0${gtin}`, gs1DigitalLink: true,
      brandInfo, price: d.price, currency: 'EUR', purchaseUrl: '', certifications: d.certs, images: photosOf(slug), files: [], videos: videosOf(slug), documents: docsFor(d.sku, brandInfo.name),
      warrantyAndGuarantee: { images: [], files: [], videos: [], warranty: { period: 2, unit: 0, notime: false, lifetime: false }, guarantee: { period: 0, unit: 0, notime: false, lifetime: false } },
      materialSize: { size: 'XS / S / M / L / XL', materials: d.materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })) },
      maintenance: { iconIds: d.icons, ...d.care }, disposal: sibling.disposal || {}, circularity: sibling.circularity || {},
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
      const epc = `30340F${(0x4F00 + i).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
      await ProductIdentifier.create({ product_id: prod._id, company_id: companyId, source_type: 'rfid', raw_value: epc, gtin: '', note: `Item #${q}` });
      await resolvePmc({ product_id: prod._id, company_id: companyId, qrcode_id: q, source_type: 'rfid', raw_value: epc });
    }
    await Product.updateOne({ _id: prod._id }, { $set: { total_minted_amount: 40, printed_amount: 16, 'identifier_printed_amounts.rfid': 12, 'identifier_printed_amounts.gs1dl': 5, 'identifier_printed_amounts.barcode': 1 } });
    await ProductHolding.create({ product_id: prod._id, owner: { kind: 'Company', id: companyId, email: '', name: brandInfo.name }, quantity: 40 });
    const pmcCode = {};
    for (const pm of await PMC.find({ product_id: prod._id, qrcode_id: { $ne: null } }).select('qrcode_id pmc_code').lean()) pmcCode[pm.qrcode_id] = pm.pmc_code;
    const docs = [];
    const now = Date.now();
    for (let k = 0; k < 70; k++) {
      const q = 1 + Math.floor(rnd() * 40);
      const when = now - Math.floor(Math.pow(rnd(), 1.7) * 60) * 86400000 - Math.floor(rnd() * 86400000 * 0.9);
      const [country, region, city, lat, lon] = weighted(EU_CITIES.map((c) => [c, c[5]]));
      docs.push({ product_id: prod._id, qrcode_id: q, encrypt_data: buildPublicProductUrl(prod._id, q), user_id: weighted([[SHOPPER, 12], [pick(OTHER_USERS), 18], [null, 70]]), scanned_at: new Date(when), createdAt: new Date(when), updatedAt: new Date(when), source: rnd() < 0.85 ? 'scan' : 'visit', ip: '', location: { country, region, city, latitude: +(lat + (rnd() - 0.5) * 0.08).toFixed(4), longitude: +(lon + (rnd() - 0.5) * 0.08).toFixed(4), source: 'gps' }, security_verified: null, security_qrcode_id: null, pmc_code: pmcCode[q] || '', identifier_type: 'qr' });
    }
    await ScanRecord.insertMany(docs);
  }

  // 2. Every live piece: photos on the clean backdrop, three videos, and its
  //    category's warm picture.
  for (const [sku, slug] of Object.entries(SLUGS)) {
    const p = await products.findOne({ skuStyleNumber: sku });
    if (!p) { console.log('not found', sku); continue; }
    const cat = String(p.itemCategory || '').toLowerCase();
    const set = { images: photosOf(slug), videos: videosOf(slug), updatedAt: new Date() };
    if (CATEGORIES.includes(cat)) set.cutoutImage = `cat-${cat}.jpg`;
    await products.updateOne({ _id: p._id }, { $set: set });
    console.log('media', sku, set.images.length, 'photos + 3 videos');
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
