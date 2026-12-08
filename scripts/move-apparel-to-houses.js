/* eslint-disable no-console */
// The 12 older apparel demo products move from the Yometel brand into the
// three luxury houses (client 2026-12-08): the product's company, owner,
// brand, second-life contacts, and its codes, identifiers and stock follow.
// A backup is written first; --restore puts them back from it.
//   node scripts/move-apparel-to-houses.js
//   node scripts/move-apparel-to-houses.js --restore /home/ubuntu/backup-....json
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const MOVE = {
  'Camel Wool Coat': 'aurele',
  'Navy Wool Blazer': 'aurele',
  'Linen Blend Jacket': 'aurele',
  'Tweed Jacket': 'ashcombe',
  'Cream Cable-Knit Sweater': 'ashcombe',
  'Beige Trench Coat': 'ashcombe',
  'Grey Wool Scarf': 'ashcombe',
  'Shirt Jacket': 'ashcombe',
  'Suede Bomber Jacket': 'vellacorte',
  'Indigo Denim Jacket': 'vellacorte',
  'Selvedge Denim Jeans': 'vellacorte',
  'Blue Denim Pants': 'vellacorte',
};
const HOUSE_EMAIL = { aurele: 'atelier@aurele-demo.example', vellacorte: 'atelier@vellacorte-demo.example', ashcombe: 'studio@ashcombe-demo.example' };
const SERVICE = {
  aurele: { email: 'service@aurele-demo.example', phone: '+33 1 00 00 19 61' },
  vellacorte: { email: 'service@vellacorte-demo.example', phone: '+39 02 0000 1974' },
  ashcombe: { email: 'service@ashcombe-demo.example', phone: '+44 20 0000 1988' },
};
const PARTNER = { repair: 'Atelier', resell: 'Pre-Owned', rent: 'Rental', recycle: 'take-back' };
const LINKED = ['qrcodes', 'productidentifiers', 'pmcs', 'pmcidentifiers'];
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');

  const restoreAt = process.argv.indexOf('--restore');
  if (restoreAt > -1) {
    const b = JSON.parse(fs.readFileSync(process.argv[restoreAt + 1], 'utf8'));
    for (const p of b.products) {
      const { _id, ...rest } = p;
      await products.updateOne({ _id: new mongoose.Types.ObjectId(String(_id)) }, { $set: { company_id: new mongoose.Types.ObjectId(String(rest.company_id)), current_owner: rest.current_owner, brandInfo: rest.brandInfo, circularity: rest.circularity } });
    }
    for (const c of LINKED) for (const d of b[c] || []) await db.collection(c).updateOne({ _id: new mongoose.Types.ObjectId(String(d._id)) }, { $set: { company_id: new mongoose.Types.ObjectId(String(d.company_id)) } });
    for (const d of b.productholdings || []) await db.collection('productholdings').updateOne({ _id: new mongoose.Types.ObjectId(String(d._id)) }, { $set: { owner: d.owner } });
    console.log('restored', b.products.length);
    await mongoose.disconnect();
    return;
  }

  const houses = {};
  for (const [key, email] of Object.entries(HOUSE_EMAIL)) {
    const co = await db.collection('companies').findOne({ email });
    if (!co) throw new Error(`house not found: ${email}`);
    const brand = await db.collection('brands').findOne({ company_id: co._id });
    houses[key] = { co, brand };
  }
  const docs = await products.find({ name: { $in: Object.keys(MOVE) }, 'brandInfo.name': 'Yometel', is_deleted: { $ne: true } }).toArray();
  const ids = docs.map((d) => d._id);
  const backup = { products: docs };
  for (const c of LINKED) backup[c] = await db.collection(c).find({ product_id: { $in: ids } }).project({ company_id: 1 }).toArray();
  backup.productholdings = await db.collection('productholdings').find({ product_id: { $in: ids } }).project({ owner: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-move-apparel.json`;
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log('backup', file, docs.length);

  for (const p of docs) {
    const key = MOVE[p.name];
    const { co, brand } = houses[key];
    const oldCo = p.company_id;
    const brandInfo = { ...(p.brandInfo || {}), name: brand.name, detail: brand.detail || '', websiteUrl: '', logoUrl: brand.logoUrl || '', coverUrl: brand.coverUrl || '' };
    const circ = { ...(p.circularity || {}) };
    for (const s of Object.keys(PARTNER)) {
      if (!circ[s]) continue;
      circ[s] = { ...circ[s], partnerName: `${brand.name} ${PARTNER[s]}`, email: SERVICE[key].email, phone: SERVICE[key].phone, url: '' };
    }
    const owner = p.current_owner && p.current_owner.kind === 'Company' && String(p.current_owner.id) === String(oldCo) ? { kind: 'Company', id: co._id } : p.current_owner;
    await products.updateOne({ _id: p._id }, { $set: { company_id: co._id, current_owner: owner, brandInfo, circularity: circ, updatedAt: new Date() } });
    for (const c of LINKED) await db.collection(c).updateMany({ product_id: p._id, company_id: oldCo }, { $set: { company_id: co._id } });
    await db.collection('productholdings').updateMany({ product_id: p._id, 'owner.kind': 'Company', 'owner.id': oldCo }, { $set: { 'owner.id': co._id, 'owner.name': brand.name } });
    console.log(p.name, '->', brand.name);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
