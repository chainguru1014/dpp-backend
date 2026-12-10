/* eslint-disable no-console */
// The Black Lambskin Biker Jacket was filed under the company "Koji Wada"
// although it is a Vellacorte piece (client approved the move 2026-12-10).
// Moves it, its identifiers and its passports to Vellacorte, gives it a
// GTIN under Vellacorte's GS1 prefix (8059410), its barcode the matching
// EAN-13, its RFID tags SGTIN-96 EPCs, and keeps the tag -> passport map
// (pmcidentifiers) in step. Writes a JSON backup first.
//   node scripts/move-biker-to-vellacorte.js            (does it)
//   node scripts/move-biker-to-vellacorte.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
// Ids and dates kept as {$oid} / {$date} in the backup file.
const toPlain = (v) => (v instanceof mongoose.Types.ObjectId || (v && v._bsontype && /^ObjectI[dD]$/.test(v._bsontype)) ? { $oid: String(v) }
  : v instanceof Date ? { $date: v.toISOString() }
    : Array.isArray(v) ? v.map(toPlain)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)])) : v);
const fromPlain = (v) => (Array.isArray(v) ? v.map(fromPlain)
  : v && typeof v === 'object' ? (v.$oid ? new mongoose.Types.ObjectId(v.$oid) : v.$date ? new Date(v.$date) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromPlain(x)]))) : v);
const EJSON = { stringify: (o) => JSON.stringify(toPlain(o)), parse: (t) => fromPlain(JSON.parse(t)) };
const { encodeSgtin96, gs1CheckDigit } = require(path.join(__dirname, '..', 'dist', 'utils', 'gs1'));

const NAME = 'Black Lambskin Biker Jacket';
const TARGET = 'Vellacorte S.p.A.';
const PREFIX = '8059410';

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const col = (n) => db.collection(n);
  const at = process.argv.indexOf('--restore');
  if (at > 0) {
    const b = EJSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
    for (const [name, docs] of Object.entries(b)) for (const d of docs) await col(name).replaceOne({ _id: d._id }, d, { upsert: true });
    console.log('restored', Object.entries(b).map(([n, d]) => `${n} ${d.length}`).join(', '));
    await mongoose.disconnect();
    return;
  }
  const p = await col('products').findOne({ name: NAME });
  const vel = await col('companies').findOne({ name: TARGET });
  if (!p || !vel) throw new Error('product or company not found');
  const ids = await col('productidentifiers').find({ product_id: p._id }).toArray();
  const pmcs = await col('pmcs').find({ product_id: p._id }).toArray();
  const raws = ids.map((x) => x.raw_value);
  const pmcIds = await col('pmcidentifiers').find({ $or: [{ raw_value: { $in: raws } }, { pmc_id: { $in: pmcs.map((x) => x._id) } }] }).toArray();
  const file = path.join(process.env.HOME || '.', `backup-biker-move-${Date.now()}.json`);
  fs.writeFileSync(file, EJSON.stringify({ products: [p], productidentifiers: ids, pmcs, pmcidentifiers: pmcIds }));
  console.log('backup', file);

  // GTIN: the next number under Vellacorte's prefix.
  let next = 1;
  (await col('products').find({ company_id: vel._id }).toArray()).forEach((x) => {
    if (String(x.gtin || '').startsWith(`0${PREFIX}`)) next = Math.max(next, Number(String(x.gtin).slice(1 + PREFIX.length, 13)) + 1);
  });
  let gtin = String(p.gtin || '');
  if (!gtin.startsWith(`0${PREFIX}`)) {
    const body = `${PREFIX}${String(next).padStart(12 - PREFIX.length, '0')}`;
    gtin = `0${body}${gs1CheckDigit(body)}`;
  }
  const ean13 = gtin.slice(1);
  await col('products').updateOne({ _id: p._id }, { $set: { company_id: vel._id, gtin, gs1DigitalLink: true } });
  await col('productidentifiers').updateMany({ product_id: p._id }, { $set: { company_id: vel._id } });
  await col('pmcs').updateMany({ product_id: p._id }, { $set: { company_id: vel._id } });

  const remap = {};
  const own = ids.find((x) => x.source_type === 'barcode' && /^456/.test(String(x.raw_value)));
  if (own && own.raw_value !== ean13) { remap[own.raw_value] = ean13; await col('productidentifiers').updateOne({ _id: own._id }, { $set: { raw_value: ean13, gtin: ean13 } }); }
  const tags = ids.filter((x) => x.source_type === 'rfid').sort((a, b) => (a.createdAt - b.createdAt) || String(a._id).localeCompare(String(b._id)));
  let k = 0;
  for (const t of tags) {
    k += 1;
    const m = /#\s*(\d+)/.exec(String(t.note || ''));
    const epc = encodeSgtin96(gtin, PREFIX.length, m ? Number(m[1]) : k, 1);
    if (!epc) continue;
    if (epc !== t.raw_value) remap[t.raw_value] = epc;
    await col('productidentifiers').updateOne({ _id: t._id }, { $set: { raw_value: epc, gtin: ean13 } });
  }
  let mapped = 0;
  for (const [from, to] of Object.entries(remap)) {
    const r = await col('pmcidentifiers').updateMany({ raw_value: from }, { $set: { raw_value: to } });
    mapped += r.modifiedCount || 0;
  }
  console.log(`${NAME}: ${p.gtin} -> ${gtin}; ${ids.length} identifiers, ${pmcs.length} passports moved; ${Object.keys(remap).length} codes re-encoded, ${mapped} tag map rows updated`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
