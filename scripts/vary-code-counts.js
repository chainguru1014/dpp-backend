/* eslint-disable no-console */
// Every demo piece had exactly 40 codes, 16 printed (client 2026-12-10:
// "should be different to seem natural"). Adds codes to each live piece,
// minted exactly as the server does (a QR code plus its passport), so the
// counts range from 40 to about 180, and sets a believable printed count.
// Nothing is removed. Added codes carry seededBy, so --restore takes them out.
//   node scripts/vary-code-counts.js
//   node scripts/vary-code-counts.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const D = (p) => require(path.join(__dirname, '..', 'dist', p));
const QRcode = D('models/qrcodeModel');
const { resolvePmc } = D('services/pmcService');
const { buildPublicProductUrl } = D('utils/publicUrl');

const TAG = 'vary-code-counts-20261210';
// Totals handed out in turn (40 = unchanged); printed share per piece.
const TOTALS = [120, 64, 180, 88, 40, 150, 72, 96, 56, 132, 48, 160, 80, 112, 60, 144, 40, 104, 68, 176, 52, 124, 84, 140, 92, 116, 44, 100];
const PRINTED = [0.75, 0.5, 0.9, 0.6, 0.4, 0.8, 0.55, 0.7, 0.45, 0.85];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const products = db.collection('products');
  const at = process.argv.indexOf('--restore');
  if (at > 0) {
    const b = JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
    for (const p of b) {
      const id = new mongoose.Types.ObjectId(p._id);
      const added = await db.collection('qrcodes').find({ product_id: id, seededBy: TAG }).project({ qrcode_id: 1 }).toArray();
      const nums = added.map((x) => x.qrcode_id);
      await db.collection('pmcs').deleteMany({ product_id: id, qrcode_id: { $in: nums } });
      await db.collection('qrcodes').deleteMany({ product_id: id, seededBy: TAG });
      await products.updateOne({ _id: id }, { $set: { total_minted_amount: p.total_minted_amount, printed_amount: p.printed_amount } });
    }
    console.log('restored', b.length);
    await mongoose.disconnect();
    return;
  }
  if (await db.collection('qrcodes').countDocuments({ seededBy: TAG })) { console.log('already done; run --restore first'); await mongoose.disconnect(); return; }
  const live = await products.find({ is_deleted: { $ne: true } }).sort({ createdAt: 1, _id: 1 }).project({ name: 1, company_id: 1, total_minted_amount: 1, printed_amount: 1, serials: 1, parentCount: 1 }).toArray();
  const file = path.join(process.env.HOME || '.', `backup-code-counts-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(live.map((p) => ({ _id: String(p._id), total_minted_amount: p.total_minted_amount || 0, printed_amount: p.printed_amount || 0 }))));
  console.log('backup', file);
  let i = 0;
  for (const p of live) {
    const have = p.total_minted_amount || 0;
    const target = Math.max(have, TOTALS[i % TOTALS.length]);
    const share = PRINTED[i % PRINTED.length];
    i += 1;
    if (have === 0 || (p.serials && p.serials.length) || p.parentCount) { console.log('skip', p.name); continue; }
    const add = target - have;
    if (add > 0) {
      // Reserve the numbers first, as the server's mint does.
      const reserved = await products.findOneAndUpdate({ _id: p._id }, { $inc: { total_minted_amount: add } }, { returnDocument: 'before', returnOriginal: true });
      const start = (reserved.value || reserved).total_minted_amount || have;
      for (let j = 1; j <= add; j += 1) {
        const n = start + j;
        const q = await QRcode.create({ product_id: p._id, company_id: p.company_id, qrcode_id: n });
        await QRcode.collection.updateOne({ _id: q._id }, { $set: { seededBy: TAG } });
        await resolvePmc({ product_id: p._id, company_id: p.company_id, qrcode_id: n, source_type: 'qr', raw_value: buildPublicProductUrl(p._id, n) });
      }
    }
    const total = have + Math.max(0, add);
    const printed = Math.max(p.printed_amount || 0, Math.round(total * share));
    await products.updateOne({ _id: p._id }, { $set: { printed_amount: printed } });
    console.log(`${p.name}: ${have} -> ${total} codes, ${printed} printed`);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
