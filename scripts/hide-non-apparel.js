/* eslint-disable no-console */
// Only apparel shows in the app and admin (client 2026-12-08): the shoe,
// eyewear and watch demo brands (Varenne, Maison Lunel, Valdier) and their
// products stay in the database but are hidden — products is_deleted with
// hiddenNonApparel: true (so they can be told from real deletions), brands
// hidden: true. A backup of what is changed is written first.
//   node scripts/hide-non-apparel.js            hide them
//   node scripts/hide-non-apparel.js --restore  show them again
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const BRANDS = ['Varenne', 'Maison Lunel', 'Valdier'];
const restore = process.argv.includes('--restore');
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');
  const brands = db.collection('brands');
  if (restore) {
    const p = await products.updateMany({ hiddenNonApparel: true }, { $set: { is_deleted: false }, $unset: { hiddenNonApparel: '' } });
    const b = await brands.updateMany({ name: { $in: BRANDS } }, { $set: { hidden: false } });
    console.log('restored products', p.modifiedCount, 'brands', b.modifiedCount);
  } else {
    const before = {
      products: await products.find({ 'brandInfo.name': { $in: BRANDS } }).project({ name: 1, is_deleted: 1, 'brandInfo.name': 1 }).toArray(),
      brands: await brands.find({ name: { $in: BRANDS } }).project({ name: 1, hidden: 1 }).toArray(),
    };
    const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-hide-non-apparel.json`;
    fs.writeFileSync(file, JSON.stringify(before));
    console.log('backup', file, before.products.length, 'products', before.brands.length, 'brands');
    const p = await products.updateMany({ 'brandInfo.name': { $in: BRANDS }, is_deleted: { $ne: true } }, { $set: { is_deleted: true, hiddenNonApparel: true } });
    const b = await brands.updateMany({ name: { $in: BRANDS } }, { $set: { hidden: true } });
    console.log('hidden products', p.modifiedCount, 'brands', b.modifiedCount);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
