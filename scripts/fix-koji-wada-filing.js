/* eslint-disable no-console */
// Two Vellacorte / Maison Aurèle pieces ended up filed under the super
// admin's own account "Koji Wada" (2026-12-10: an edit or a code run by that
// account sent its own company). Puts each product, and the codes and
// passports made for it, back under the company of its brand. JSON backup first.
//   node scripts/fix-koji-wada-filing.js
//   node scripts/fix-koji-wada-filing.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const col = (n) => db.collection(n);
  const at = process.argv.indexOf('--restore');
  if (at > 0) {
    const b = JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
    for (const [c, rows] of Object.entries(b)) {
      for (const r of rows) await col(c).updateOne({ _id: new mongoose.Types.ObjectId(r._id) }, { $set: { company_id: new mongoose.Types.ObjectId(r.company_id) } });
    }
    console.log('restored');
    await mongoose.disconnect();
    return;
  }
  const kw = await col('companies').findOne({ name: 'Koji Wada' });
  const brands = await col('brands').find({}).toArray();
  const products = await col('products').find({ company_id: kw._id, is_deleted: { $ne: true } }).toArray();
  const backup = { products: [], productidentifiers: [], pmcs: [] };
  for (const p of products) {
    const brand = brands.find((b) => String(b.company_id) !== String(kw._id) && String(b.name).trim().toLowerCase() === String(p.brandInfo?.name || '').trim().toLowerCase());
    if (!brand) { console.log('skip (no brand company):', p.name); continue; }
    backup.products.push({ _id: String(p._id), company_id: String(p.company_id) });
    for (const c of ['productidentifiers', 'pmcs']) {
      (await col(c).find({ product_id: p._id, company_id: kw._id }).toArray()).forEach((x) => backup[c].push({ _id: String(x._id), company_id: String(x.company_id) }));
    }
  }
  const file = path.join(process.env.HOME || '.', `backup-koji-wada-filing-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log('backup', file);
  for (const p of products) {
    const brand = brands.find((b) => String(b.company_id) !== String(kw._id) && String(b.name).trim().toLowerCase() === String(p.brandInfo?.name || '').trim().toLowerCase());
    if (!brand) continue;
    await col('products').updateOne({ _id: p._id }, { $set: { company_id: brand.company_id } });
    const a = await col('productidentifiers').updateMany({ product_id: p._id, company_id: kw._id }, { $set: { company_id: brand.company_id } });
    const b = await col('pmcs').updateMany({ product_id: p._id, company_id: kw._id }, { $set: { company_id: brand.company_id } });
    console.log(`${p.name} -> ${brand.name}; ${a.modifiedCount} codes, ${b.modifiedCount} passports`);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
