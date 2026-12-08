/* eslint-disable no-console */
// Every product offers the four Second life services (client 2026-12-08):
// repair, resale, rental and recycling. A service a product did not have yet
// is switched on and takes requests through the app; what a brand already
// wrote for a service (partner, link, cost ...) is kept.
// Run on the server from the backend folder: node scripts/enable-all-second-life.js
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const KINDS = ['repair', 'resell', 'rent', 'recycle'];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const products = mongoose.connection.db.collection('products');
  const all = await products.find({ is_deleted: { $ne: true } }).project({ circularity: 1 }).toArray();
  const file = `/home/ubuntu/backup-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-circularity.json`;
  fs.writeFileSync(file, JSON.stringify(all));
  console.log('backup', file, all.length, 'products');
  let changed = 0;
  for (const p of all) {
    const c = p.circularity && typeof p.circularity === 'object' ? { ...p.circularity } : {};
    let touched = false;
    KINDS.forEach((k) => {
      const s = c[k] && typeof c[k] === 'object' ? { ...c[k] } : {};
      if (!s.enabled || !s.acceptRequests) {
        s.enabled = true;
        s.acceptRequests = true;
        c[k] = s;
        touched = true;
      }
    });
    if (touched) {
      await products.updateOne({ _id: p._id }, { $set: { circularity: c } });
      changed += 1;
    }
  }
  console.log('updated', changed);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
