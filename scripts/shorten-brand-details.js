/* eslint-disable no-console */
// Shorter brand descriptions (client 2026-12-09): each fits the brand card's
// two lines with no "...". Set in the Brand, the company's brand and every
// product's brandInfo.
//   node scripts/shorten-brand-details.js
//   node scripts/shorten-brand-details.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const DETAIL = {
  'Maison Aurèle': 'Coats and tailoring, hand-finished in Paris',
  Vellacorte: 'Leather and eveningwear made in Milan',
  'Linde & Vey': 'Quiet ready-to-wear, cut in Copenhagen',
  Nerovanta: 'Hand-made leather and shirts from Florence',
};
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const names = Object.keys(DETAIL);
  const oid = (id) => new mongoose.Types.ObjectId(id);
  if (process.argv[2] === '--restore') {
    const b = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    for (const x of b.brands) await db.collection('brands').updateOne({ _id: oid(x._id) }, { $set: { detail: x.detail || '' } });
    for (const x of b.companies) await db.collection('companies').updateOne({ _id: oid(x._id) }, { $set: { 'brand.detail': x.brand?.detail || '' } });
    for (const x of b.products) await db.collection('products').updateOne({ _id: oid(x._id) }, { $set: { 'brandInfo.detail': x.brandInfo?.detail || '' } });
    console.log('restored');
    await mongoose.disconnect();
    return;
  }
  const brands = await db.collection('brands').find({ name: { $in: names } }).project({ detail: 1, name: 1 }).toArray();
  const companies = await db.collection('companies').find({ 'brand.name': { $in: names } }).project({ 'brand.detail': 1, 'brand.name': 1 }).toArray();
  const products = await db.collection('products').find({ 'brandInfo.name': { $in: names } }).project({ 'brandInfo.detail': 1, 'brandInfo.name': 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-brand-details.json`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ brands, companies, products }));
  console.log('backup', file);
  for (const [name, detail] of Object.entries(DETAIL)) {
    const a = await db.collection('brands').updateMany({ name }, { $set: { detail } });
    const b = await db.collection('companies').updateMany({ 'brand.name': name }, { $set: { 'brand.detail': detail } });
    const c = await db.collection('products').updateMany({ 'brandInfo.name': name }, { $set: { 'brandInfo.detail': detail } });
    console.log(name, a.modifiedCount, b.modifiedCount, c.modifiedCount);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
