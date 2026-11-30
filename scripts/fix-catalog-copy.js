/* eslint-disable no-console */
// Copy fixes on the demo catalogue (client 2026-11-30):
//  - product types that repeated their category ("Sunglasses · Sunglasses",
//    "Dress watches · Dress watch") or said too little ("Men's Denim");
//  - eyewear sizes written with the "□" box sign, which some phones show as
//    a missing-character box: "58-15-145" and "Lens 58 mm, bridge 15 mm,
//    temples 145 mm" instead;
//  - each demo company's industry.
// Run on the server from the backend folder: node scripts/fix-catalog-copy.js
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const TYPES = {
  'LNL-SU-HV01': 'Acetate sunglasses', 'LNL-SU-TI02': 'Round sunglasses', 'LNL-SU-GP03': 'Pilot sunglasses', 'LNL-SU-AV04': 'Aviator sunglasses',
  'LNL-OP-HV05': 'Panto frame', 'LNL-OP-GW06': 'Round wire frame', 'LNL-OP-BK07': 'Round acetate frame',
  'VLD-CH-RC01': 'Automatic', 'VLD-CH-BK02': 'Automatic', 'VLD-CH-ST03': 'Automatic',
  'VLD-DV-PR04': 'Automatic, 300 m', 'VLD-DV-GM05': 'Automatic GMT, 200 m',
  'VLD-DR-WH06': 'Hand-wound', 'VLD-DR-SV07': 'Automatic',
  'DNM-2609-01': "Men's jeans", 'OTH-2544-65': 'Overshirt',
};
const INDUSTRY = { 'atelier@varenne-demo.example': 'footwearLeather', 'atelier@lunel-demo.example': 'eyewear', 'manufacture@valdier-demo.example': 'watchesJewellery', 'manager@yometel.com': 'apparelTextiles' };

const frame = (s) => String(s || '').replace(/(\d+)\s*□\s*(\d+)\s+(\d+)/g, '$1-$2-$3');
const fit = (s) => String(s || '').replace(/(\d+)\s*□\s*(\d+),\s*temples\s*(\d+)\s*mm/g, 'Lens $1 mm, bridge $2 mm, temples $3 mm');

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');
  const touched = await products.find({ $or: [{ skuStyleNumber: { $in: Object.keys(TYPES) } }, { size: /□/ }, { 'detailFacts.fit': /□/ }] }).toArray();
  const companies = await db.collection('companies').find({ email: { $in: Object.keys(INDUSTRY) } }).project({ email: 1, companyType: 1 }).toArray();
  const file = `/home/ubuntu/backup-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-catalog-copy.json`;
  fs.writeFileSync(file, JSON.stringify({ products: touched, companies }));
  console.log('backup', file);
  for (const p of touched) {
    const set = {};
    if (TYPES[p.skuStyleNumber]) set.productType = TYPES[p.skuStyleNumber];
    if (/□/.test(p.size || '')) { set.size = frame(p.size); set['materialSize.size'] = frame(p.materialSize?.size); }
    if (Array.isArray(p.sizes) && p.sizes.some((x) => /□/.test(x.label || ''))) set.sizes = p.sizes.map((x) => ({ ...x, label: frame(x.label) }));
    if (/□/.test(p.detailFacts?.fit || '')) set['detailFacts.fit'] = fit(p.detailFacts.fit);
    if (Object.keys(set).length) { await products.updateOne({ _id: p._id }, { $set: { ...set, updatedAt: new Date() } }); console.log(p.name, JSON.stringify(set)); }
  }
  for (const c of companies) {
    await db.collection('companies').updateOne({ _id: c._id }, { $set: { companyType: INDUSTRY[c.email] } });
    console.log('industry', c.email, INDUSTRY[c.email]);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
