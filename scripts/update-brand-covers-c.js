/* eslint-disable no-console */
// Real-looking brand covers (client 2026-12-09: "not from product images"): free Pexels photos of ateliers and workshops, cropped 1600x900 (sources in update-brand-covers-c-sources.txt).
// client 2026-12-08): brand-<key>-cover-c.jpg, in the Brand, the company's
// brand and every product's brandInfo. The Products page draws the cover with
// the logo large across the bottom. Files must already be in dist/uploads.
//   node scripts/update-brand-covers.js
//   node scripts/update-brand-covers.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const HOUSES = { 'Maison Aurèle': 'aurele', Vellacorte: 'vellacorte', 'Linde & Vey': 'linde', Nerovanta: 'nerovanta' };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const names = Object.keys(HOUSES);
  if (process.argv[2] === '--restore') {
    const b = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    for (const x of b.brands) await db.collection('brands').updateOne({ _id: new mongoose.Types.ObjectId(x._id) }, { $set: { coverUrl: x.coverUrl || '' } });
    for (const x of b.companies) await db.collection('companies').updateOne({ _id: new mongoose.Types.ObjectId(x._id) }, { $set: { 'brand.coverUrl': x.brand?.coverUrl || '' } });
    for (const x of b.products) await db.collection('products').updateOne({ _id: new mongoose.Types.ObjectId(x._id) }, { $set: { 'brandInfo.coverUrl': x.brandInfo?.coverUrl || '' } });
    console.log('restored');
    await mongoose.disconnect();
    return;
  }
  const missing = Object.values(HOUSES).map((k) => `brand-${k}-cover-c.jpg`).filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing', missing); process.exit(1); }
  const brands = await db.collection('brands').find({ name: { $in: names } }).project({ coverUrl: 1, name: 1 }).toArray();
  const companies = await db.collection('companies').find({ 'brand.name': { $in: names } }).project({ brand: 1 }).toArray();
  const products = await db.collection('products').find({ 'brandInfo.name': { $in: names } }).project({ brandInfo: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-brand-covers-c.json`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ brands, companies, products }));
  console.log('backup', file);
  for (const [name, key] of Object.entries(HOUSES)) {
    const cover = `brand-${key}-cover-c.jpg`;
    const a = await db.collection('brands').updateMany({ name }, { $set: { coverUrl: cover } });
    const b = await db.collection('companies').updateMany({ 'brand.name': name }, { $set: { 'brand.coverUrl': cover } });
    const c = await db.collection('products').updateMany({ 'brandInfo.name': name }, { $set: { 'brandInfo.coverUrl': cover } });
    console.log(name, a.modifiedCount, b.modifiedCount, c.modifiedCount);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
