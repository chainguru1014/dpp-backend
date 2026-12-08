/* eslint-disable no-console */
// Luxury studio pictures for the apparel products (client 2026-12-08): every
// photo with the model and garment on one light studio backdrop, 4:5, the
// first a clean studio shot; cut-outs for the new categories' tiles.
// Reads scripts/studio-images.json { productId: { images, cutout } }; the
// files (st-*.jpg, cut-*.png) must already be in dist/uploads.
//   node scripts/apply-studio-images.js            apply
//   node scripts/apply-studio-images.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'studio-images.json'), 'utf8'));
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const products = mongoose.connection.db.collection('products');
  const at = process.argv.indexOf('--restore');
  if (at > -1) {
    const b = JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
    for (const p of b) await products.updateOne({ _id: new mongoose.Types.ObjectId(String(p._id)) }, { $set: { images: p.images, cutoutImage: p.cutoutImage || '' } });
    console.log('restored', b.length);
    process.exit(0);
  }
  const ids = Object.keys(MAP).map((id) => new mongoose.Types.ObjectId(id));
  const before = await products.find({ _id: { $in: ids } }).project({ images: 1, cutoutImage: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-studio-images.json`;
  fs.writeFileSync(file, JSON.stringify(before));
  console.log('backup', file, before.length);
  const missing = Object.values(MAP).flatMap((m) => [...m.images, m.cutout].filter(Boolean)).filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing', missing.slice(0, 5)); process.exit(1); }
  for (const [id, m] of Object.entries(MAP)) {
    const set = { images: m.images, updatedAt: new Date() };
    if (m.cutout) set.cutoutImage = m.cutout;
    await products.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: set });
  }
  console.log('updated', Object.keys(MAP).length);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
