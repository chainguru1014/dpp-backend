/* eslint-disable no-console */
// Media round 2 for the shoe / eyewear / watch demo products (client
// 2026-11-30): product-centred pictures, a product-only cut-out for the
// Categories tiles, videos, and a real online store page for "Buy online".
// Reads scripts/seed-accessories-media.json ({ sku: { images, cutoutImage,
// videos: [{ url, poster }], purchaseUrl } }); files must already be in
// dist/uploads. Run on the server from the backend folder:
//   node scripts/update-accessories-media.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const MEDIA = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-accessories-media.json'), 'utf8'));
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const products = mongoose.connection.db.collection('products');
  const skus = Object.keys(MEDIA);
  const before = await products.find({ skuStyleNumber: { $in: skus } }).project({ skuStyleNumber: 1, images: 1, videos: 1, cutoutImage: 1, purchaseUrl: 1 }).toArray();
  const backupFile = `/home/ubuntu/backup-${dateKeyJst(new Date())}-accessories-media.json`;
  fs.writeFileSync(backupFile, JSON.stringify(before));
  console.log('backup', backupFile, before.length);

  const files = (m) => [...m.images, m.cutoutImage, ...m.videos.flatMap((v) => [v.url, v.poster])].filter(Boolean);
  const missing = skus.flatMap((s) => files(MEDIA[s])).filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing in dist/uploads:', missing.join(', ')); process.exit(1); }

  for (const sku of skus) {
    const m = MEDIA[sku];
    const p = await products.findOne({ skuStyleNumber: sku, is_deleted: { $ne: true } });
    if (!p) { console.log('not found', sku); continue; }
    const videos = m.videos.map((v) => ({ url: v.url, poster: v.poster, description: p.name }));
    await products.updateOne({ _id: p._id }, { $set: { images: m.images, cutoutImage: m.cutoutImage || '', videos, purchaseUrl: m.purchaseUrl || '', updatedAt: new Date() } });
    console.log(sku, p.name, m.images.length, 'pictures,', videos.length, 'videos');
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
