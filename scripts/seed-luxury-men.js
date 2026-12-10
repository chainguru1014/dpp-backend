/* eslint-disable no-console */
// A men's line (client 2026-12-10): nine pieces across the four houses, and
// two new categories (Suits, Footwear; Accessories already existed). Every
// piece is a free-licence Pexels studio shoot (sources in
// seed-luxury-men-sources.txt), its photos on the one #F5F3EF backdrop
// (bg-<slug>-<n>.jpg), three showcase videos (vid-<slug>-{1,2,3}.mp4 + .jpg),
// three documents (doc-<sku>-*.pdf) and a complete EU-only passport. Men's
// sizes are IT 46–54, shoes EU 40–45, small leather goods one size.
// Every scan made here belongs to one of the current consumer accounts.
// Files must already be in dist/uploads. The data is in
// seed-luxury-men-data.json.
//   node scripts/seed-luxury-men.js
//   node scripts/seed-luxury-men.js --restore    (hides the nine pieces again)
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
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-luxury-men-data.json'), 'utf8'));
const COMPANY = {
  AURELE: '6b1824423cfc7ed0345ea110', VELLACORTE: '6b1824423cfc7ed0345ea11a', LINDE: '6b184c7b88f4d8ebc0ac097f', NEROVANTA: '6b184c7b88f4d8ebc0ac0989',
};
const NEW_CATEGORIES = [{ key: 'suits', label: 'Suits', skuPrefix: 'SUT' }, { key: 'footwear', label: 'Footwear', skuPrefix: 'FTW' }, { key: 'accessories', label: 'Accessories', skuPrefix: 'ACC' }];
const EU_CITIES = [['France', 'Île-de-France', 'Paris', 48.86, 2.35, 10], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 9], ['Germany', 'Berlin', 'Berlin', 52.52, 13.40, 9], ['Germany', 'Bavaria', 'Munich', 48.14, 11.58, 6], ['Denmark', 'Capital Region', 'Copenhagen', 55.68, 12.57, 5], ['Italy', 'Tuscany', 'Florence', 43.77, 11.26, 5], ['Netherlands', 'North Holland', 'Amsterdam', 52.37, 4.90, 6], ['Spain', 'Madrid', 'Madrid', 40.42, -3.70, 5], ['Belgium', 'Brussels', 'Brussels', 50.85, 4.35, 3], ['Austria', 'Vienna', 'Vienna', 48.21, 16.37, 3]];
const VIDEO_TEXT = ['The look, in the studio', 'Up close: material and finish', 'The silhouette, top to bottom'];
const CERT = {
  OEKO: { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' },
  LWG: { title: 'Leather Working Group — Gold', issuer: 'Leather Working Group', content: 'The tannery meets the highest LWG rating for water, energy and chemical management.', validUntil: '2027-09-30' },
  RWS: { title: 'Responsible Wool Standard (RWS)', issuer: 'Textile Exchange', content: 'The wool comes from farms that care for their animals and their land.', validUntil: '2027-06-30' },
  GOTS: { title: 'Global Organic Textile Standard (GOTS)', issuer: 'Global Standard gGmbH', content: 'The cotton is certified organic from field to finished fabric.', validUntil: '2027-05-31' },
};
let seed = 20261210;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const STOCK = [1, 3, 4, 3, 1, 1];
const sizesOf = (kind) => {
  const labels = kind === 'menIT' ? ['46', '48', '50', '52', '54'] : kind === 'shoesEU' ? ['40', '41', '42', '43', '44', '45'] : kind === 'one' ? ['One size'] : ['XS', 'S', 'M', 'L', 'XL'];
  const system = kind === 'menIT' ? 'IT' : kind === 'shoesEU' ? 'EU' : kind === 'one' ? 'ONE' : 'INT';
  const sizes = labels.map((label, i) => ({ label, floor: kind === 'one' ? 6 : STOCK[i] || 0, back: kind === 'one' ? 4 : Math.max(0, 5 - (STOCK[i] || 0)) }));
  return { size: labels.join(' / '), sizes, sizeSystem: system };
};
const docsFor = (d, house) => [
  { title: 'Care and repair guide', kind: 'care-guide', issuer: house, date: '2026-11-02', fileUrl: `doc-${d.sku.toLowerCase()}-care-guide.pdf`, note: 'Everyday care, storage and repairs' },
  { title: 'Product safety information', kind: 'safety', issuer: house, date: '2026-11-02', fileUrl: `doc-${d.sku.toLowerCase()}-safety.pdf`, note: 'Manufacturer, use and contact (GPSR)' },
  d.cat === 'footwear'
    ? { title: 'Materials statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: `doc-${d.sku.toLowerCase()}-composition.pdf`, note: 'Upper, lining and sole (Directive 94/11/EC)' }
    : d.cat === 'accessories'
      ? { title: 'Materials statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: `doc-${d.sku.toLowerCase()}-composition.pdf`, note: 'Leather and fittings' }
      : { title: 'Fibre composition statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: `doc-${d.sku.toLowerCase()}-composition.pdf`, note: 'Fibres and percentages (EU 1007/2011)' },
];
const photosOf = (slug) => fs.readdirSync(UPLOADS).filter((f) => new RegExp(`^bg-${slug}-\\d+\\.jpg$`).test(f)).sort((a, b) => Number(a.match(/(\d+)\.jpg$/)[1]) - Number(b.match(/(\d+)\.jpg$/)[1]));
const videosOf = (slug) => [1, 2, 3].map((n) => ({ url: `vid-${slug}-${n}.mp4`, poster: `vid-${slug}-${n}.jpg`, description: VIDEO_TEXT[n - 1] }));

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');
  if (process.argv[2] === '--restore') {
    const r = await products.updateMany({ skuStyleNumber: { $in: DATA.map((d) => d.sku) } }, { $set: { is_deleted: true, hiddenMen: true } });
    console.log('hid', r.modifiedCount);
    await mongoose.disconnect();
    return;
  }

  const missing = [];
  for (const d of DATA) {
    if (photosOf(d.slug).length < 4) missing.push(`bg-${d.slug}-*.jpg`);
    for (const f of [...videosOf(d.slug).flatMap((v) => [v.url, v.poster]), ...docsFor(d, '').map((x) => x.fileUrl), `cat-${d.cat}.png`]) if (!fs.existsSync(path.join(UPLOADS, f))) missing.push(f);
  }
  if (missing.length) { console.error('missing', missing.slice(0, 10), missing.length); process.exit(1); }

  // The categories: Suits and Footwear new, Accessories already there.
  const settings = db.collection('platformsettings');
  const cats = (await settings.findOne({ key: 'itemCategories' }))?.itemCategories || [];
  const add = NEW_CATEGORIES.filter((c) => !cats.some((x) => x.key === c.key));
  if (add.length) await settings.updateOne({ key: 'itemCategories' }, { $push: { itemCategories: { $each: add } } });
  console.log('categories added', add.map((c) => c.key));

  // Today's consumer accounts own every scan made here.
  const consumers = (await db.collection('users').find({}, { projection: { _id: 1 } }).toArray()).map((u) => u._id);
  if (!consumers.length) { console.error('no consumers'); process.exit(1); }

  for (const [i, d] of DATA.entries()) {
    const companyId = new mongoose.Types.ObjectId(COMPANY[d.company]);
    if (await Product.findOne({ skuStyleNumber: d.sku })) {
      await products.updateOne({ skuStyleNumber: d.sku }, { $set: { is_deleted: false, images: photosOf(d.slug), videos: videosOf(d.slug) }, $unset: { hiddenMen: '' } });
      console.log('exists, shown again', d.name);
      continue;
    }
    const sibling = await products.findOne({ company_id: companyId, is_deleted: { $ne: true } });
    const brandInfo = sibling.brandInfo;
    // GS1 company prefixes of the house's own country (EU fit, client
    // 2026-12-10): France 37, Italy 80, Denmark 57.
    const GS1 = { AURELE: '3770019', VELLACORTE: '8059410', NEROVANTA: '8059420', LINDE: '5790012' };
    const gtin = ean13(`${GS1[d.company]}${String(200 + i).padStart(5, '0')}`);
    const co2t = `${(d.km * 0.0002).toFixed(2)} kg CO₂e`;
    const [co2Avoided, waterSaved, energySaved] = d.impact;
    const sz = sizesOf(d.sizes);
    const prod = await Product.create({
      company_id: companyId, current_owner: { kind: 'Company', id: companyId },
      name: d.name, model: d.model, detail: d.detail, aboutProduct: d.about, productType: d.type, color: d.color, colorHex: d.colorHex,
      size: sz.size, sizes: sz.sizes, sizeSystem: sz.sizeSystem, manufactureDate: d.date, warrantyStatus: 'Active', warrantyValidYears: 2,
      detailFacts: { ...d.facts, traceableIdentity: 'Traceable' }, itemCategory: d.cat, skuStyleNumber: d.sku, gtin: `0${gtin}`, gs1DigitalLink: true,
      brandInfo, price: d.price, currency: 'EUR', purchaseUrl: '', certifications: d.certs.map((k) => CERT[k]), images: photosOf(d.slug), cutoutImage: `cat-${d.cat}.png`, files: [], videos: videosOf(d.slug), documents: docsFor(d, brandInfo.name),
      warrantyAndGuarantee: { images: [], files: [], videos: [], warranty: { period: 2, unit: 0, notime: false, lifetime: false }, guarantee: { period: 0, unit: 0, notime: false, lifetime: false } },
      materialSize: { size: sz.size, materials: d.materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })) },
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
      const epc = `30340F${(0x5F00 + i).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
      await ProductIdentifier.create({ product_id: prod._id, company_id: companyId, source_type: 'rfid', raw_value: epc, gtin: '', note: `Item #${q}` });
      await resolvePmc({ product_id: prod._id, company_id: companyId, qrcode_id: q, source_type: 'rfid', raw_value: epc });
    }
    await Product.updateOne({ _id: prod._id }, { $set: { total_minted_amount: 40, printed_amount: 16, 'identifier_printed_amounts.rfid': 12, 'identifier_printed_amounts.gs1dl': 5, 'identifier_printed_amounts.barcode': 1 } });
    await ProductHolding.create({ product_id: prod._id, owner: { kind: 'Company', id: companyId, email: '', name: brandInfo.name }, quantity: 40 });
    const pmcCode = {};
    for (const pm of await PMC.find({ product_id: prod._id, qrcode_id: { $ne: null } }).select('qrcode_id pmc_code').lean()) pmcCode[pm.qrcode_id] = pm.pmc_code;
    const docs = [];
    const now = Date.now();
    for (let k = 0; k < 60; k++) {
      const q = 1 + Math.floor(rnd() * 40);
      const when = now - Math.floor(Math.pow(rnd(), 1.7) * 60) * 86400000 - Math.floor(rnd() * 86400000 * 0.9);
      const [country, region, city, lat, lon] = weighted(EU_CITIES.map((c) => [c, c[5]]));
      docs.push({ product_id: prod._id, qrcode_id: q, encrypt_data: buildPublicProductUrl(prod._id, q), user_id: consumers[k % consumers.length], scanned_at: new Date(when), createdAt: new Date(when), updatedAt: new Date(when), source: rnd() < 0.85 ? 'scan' : 'visit', ip: '', location: { country, region, city, latitude: +(lat + (rnd() - 0.5) * 0.08).toFixed(4), longitude: +(lon + (rnd() - 0.5) * 0.08).toFixed(4), source: 'gps' }, security_verified: null, security_qrcode_id: null, pmc_code: pmcCode[q] || '', identifier_type: 'qr' });
    }
    await ScanRecord.insertMany(docs);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
