/* eslint-disable no-console */
// The Taupe Mohair Crew-Neck Sweater (AUR-KN-TP07) used photos from the same
// shoot as the Oatmeal Brushed Wool Sweater, so the two looked like one
// product (client 2026-12-08). It becomes the Ivory Cashmere Crew-Neck
// Sweater (AUR-KN-IV07, menswear), from a different studio shoot (Pexels,
// sources in seed-luxury-more-sources.txt). Its codes, scans and holdings stay.
// Files must already be in dist/uploads: bg-ivory-cashmere-*.jpg,
// vid-ivory-cashmere-{1,2,3}.{mp4,jpg}, doc-aur-kn-iv07-*.pdf.
//   node scripts/replace-knit-duplicate.js
//   node scripts/replace-knit-duplicate.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };
const SKU = 'AUR-KN-IV07';
const docs = (house) => [
  { title: 'Care and repair guide', kind: 'care-guide', issuer: house, date: '2026-11-02', fileUrl: 'doc-aur-kn-iv07-care-guide.pdf', note: 'Everyday care, storage and repairs' },
  { title: 'Product safety information', kind: 'safety', issuer: house, date: '2026-11-02', fileUrl: 'doc-aur-kn-iv07-safety.pdf', note: 'Manufacturer, use and contact (GPSR)' },
  { title: 'Fibre composition statement', kind: 'composition', issuer: house, date: '2026-11-02', fileUrl: 'doc-aur-kn-iv07-composition.pdf', note: 'Fibres and percentages (EU 1007/2011)' },
];
const VIDEO_TEXT = ['The look, in the studio', 'Up close: fabric and finish', 'The silhouette, collar to hem'];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const products = mongoose.connection.db.collection('products');
  if (process.argv[2] === '--restore') {
    const old = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    const { _id, ...rest } = old;
    await products.replaceOne({ _id: new mongoose.Types.ObjectId(_id) }, { _id: new mongoose.Types.ObjectId(_id), ...rest });
    console.log('restored', rest.name);
    await mongoose.disconnect();
    return;
  }
  const p = await products.findOne({ skuStyleNumber: { $in: ['AUR-KN-TP07', SKU] } });
  if (!p) { console.error('not found'); process.exit(1); }
  const images = fs.readdirSync(UPLOADS).filter((f) => /^bg-ivory-cashmere-\d+\.jpg$/.test(f)).sort((a, b) => Number(a.match(/(\d+)\.jpg$/)[1]) - Number(b.match(/(\d+)\.jpg$/)[1]));
  const need = [...[1, 2, 3].flatMap((n) => [`vid-ivory-cashmere-${n}.mp4`, `vid-ivory-cashmere-${n}.jpg`]), ...docs('').map((d) => d.fileUrl)];
  const missing = need.filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length || images.length < 4) { console.error('missing', missing, images.length); process.exit(1); }
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-replace-knit-duplicate.json`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ ...p, _id: String(p._id) }));
  console.log('backup', file);
  const house = p.brandInfo?.name || 'Maison Aurèle';
  const t = p.traceabilityEsg || {};
  const materials = [['Cashmere', 100, 'Prato, Italy', 'Filatura di Prato']];
  await products.updateOne({ _id: p._id }, { $set: {
    skuStyleNumber: SKU,
    name: 'Ivory Cashmere Crew-Neck Sweater', model: 'Pure cashmere · relaxed crew neck', productType: "Men's sweater", color: 'Ivory', colorHex: '#efe9df', price: 1150,
    detail: 'Pure two-ply cashmere\nRelaxed fit, set-in sleeves\nRibbed crew neck, cuffs and hem\nHand-linked seams',
    aboutProduct: 'A relaxed crew-neck in soft ivory two-ply cashmere, spun and knitted in Prato and hand-linked at every seam. Its Digital Product Passport records the mill, every repair and every owner.',
    detailFacts: { material: '100% cashmere', fit: 'Relaxed — take your usual size', wash: 'Hand wash cold or dry clean', durability: 'Re-linking and darning in our atelier', traceableIdentity: 'Traceable' },
    certifications: [{ title: 'The Good Cashmere Standard', issuer: 'Aid by Trade Foundation', content: 'The cashmere comes from farms certified for animal welfare and land care.', validUntil: '2027-03-31' }, { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' }],
    'materialSize.materials': materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })),
    'maintenance.iconIds': ['wash_hand', 'bleach_no', 'tumble_dry_no', 'dry_flat', 'iron_low'],
    'maintenance.description': 'Hand wash cold with wool detergent, or dry clean. Dry flat.',
    'maintenance.tips': ['Hand wash cold with wool detergent', 'Dry flat on a towel', 'Fold, never hang', 'Rest a day between wears'],
    traceabilityEsg: { ...t, madeIn: 'Prato, Italy', originCountry: 'Italy', materialOrigins: materials.map(([m, , country, companyName]) => ({ material: m, country, companyName, icon: '' })), shippingLog: 'Shipped from Prato, Italy to Frankfurt, Germany', distance: '810 km', co2Production: '9 kg CO₂e', co2Transportation: '0.16 kg CO₂e', route: { ...(t.route || {}), origin: 'Prato, Italy', destination: 'Frankfurt, Germany', mode: 'Road', emissions: '0.16 kg CO₂e' } },
    sustainabilityImpact: { co2Avoided: '4.2 kg CO₂e', waterSaved: '1,300 litres', energySaved: '8 kWh (renewable power)', items: [] },
    images, videos: [1, 2, 3].map((n) => ({ url: `vid-ivory-cashmere-${n}.mp4`, poster: `vid-ivory-cashmere-${n}.jpg`, description: VIDEO_TEXT[n - 1] })),
    documents: docs(house), updatedAt: new Date(),
  } });
  console.log('replaced', p.name, '->', 'Ivory Cashmere Crew-Neck Sweater', images.length, 'photos + 3 videos');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
