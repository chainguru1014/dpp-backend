/* eslint-disable no-console */
// Category pictures without a backdrop (client 2026-12-08: the tile shows the
// page's own colour): cat-<key>.png (soft matte) as cutoutImage on every live
// piece of the category. Files must already be in dist/uploads.
//   node scripts/update-category-pictures.js
//   node scripts/update-category-pictures.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const CATEGORIES = ['outerwear', 'knitwear', 'tailoring', 'leather', 'dresses', 'shirts', 'trousers', 'tops'];
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const products = mongoose.connection.db.collection('products');
  if (process.argv[2] === '--restore') {
    const b = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    for (const p of b) await products.updateOne({ _id: new mongoose.Types.ObjectId(p._id) }, p.cutoutImage ? { $set: { cutoutImage: p.cutoutImage } } : { $unset: { cutoutImage: '' } });
    console.log('restored', b.length);
    await mongoose.disconnect();
    return;
  }
  const missing = CATEGORIES.map((k) => `cat-${k}.png`).filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing', missing); process.exit(1); }
  const live = await products.find({ is_deleted: { $ne: true }, itemCategory: { $in: CATEGORIES } }).project({ cutoutImage: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-category-pictures.json`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(live.map((p) => ({ ...p, _id: String(p._id) }))));
  console.log('backup', file);
  for (const k of CATEGORIES) {
    const r = await products.updateMany({ is_deleted: { $ne: true }, itemCategory: k }, { $set: { cutoutImage: `cat-${k}.png` } });
    console.log(k, r.modifiedCount);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
