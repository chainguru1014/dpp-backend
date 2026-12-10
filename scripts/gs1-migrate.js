/* eslint-disable no-console */
// Every code follows GS1 (client 2026-12-10: the EU passport expects GS1
// identifiers). For each house with a GS1 company prefix:
//  - its live products get a GTIN under that prefix (the old ones had a
//    Japanese 456… prefix), and are printed as GS1 Digital Links;
//  - their barcodes become the EAN-13 of the new GTIN;
//  - their RFID tags carry the item's SGTIN-96 EPC (GTIN + item number);
// and the separate "GS1 Link" identifiers are removed everywhere: the QR
// code of every item already is that same GS1 Digital Link.
// Back up first:  mongodump --collection=products|productidentifiers|companies
//   node scripts/gs1-migrate.js            (does it)
//   node scripts/gs1-migrate.js --dry      (only says what it would do)
require('dotenv').config();
const path = require('path');
const mongoose = require('mongoose');
const { encodeSgtin96, gs1CheckDigit } = require(path.join(__dirname, '..', 'dist', 'utils', 'gs1'));

const DRY = process.argv.includes('--dry');
// GS1 company prefixes of each house's own country (FR 37, IT 80, DK 57).
const PREFIX = {
  'Maison Aurèle SAS': '3770019',
  'Vellacorte S.p.A.': '8059410',
  'Nerovanta S.r.l.': '8059420',
  'Linde & Vey ApS': '5790012',
  'Varenne Calzoleria S.r.l.': '8059430',
  'Maison Lunel SAS': '3770029',
};

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const companies = db.collection('companies');
  const products = db.collection('products');
  const ids = db.collection('productidentifiers');

  for (const [name, prefix] of Object.entries(PREFIX)) {
    const c = await companies.findOne({ name });
    if (!c) { console.log('no company', name); continue; }
    if (!DRY) await companies.updateOne({ _id: c._id }, { $set: { gs1CompanyPrefix: prefix } });
    const refLen = 12 - prefix.length;
    const list = await products.find({ company_id: c._id }).sort({ createdAt: 1 }).toArray();
    // Numbers already used under this prefix stay; the rest follow them.
    let next = 1;
    list.forEach((p) => { if (String(p.gtin || '').startsWith(`0${prefix}`)) next = Math.max(next, Number(String(p.gtin).slice(1 + prefix.length, 13)) + 1); });
    for (const p of list) {
      let gtin = String(p.gtin || '');
      if (!gtin.startsWith(`0${prefix}`)) {
        const body = `${prefix}${String(next).padStart(refLen, '0')}`;
        next += 1;
        gtin = `0${body}${gs1CheckDigit(body)}`;
      }
      const ean13 = gtin.slice(1);
      if (!DRY) {
        await products.updateOne({ _id: p._id }, { $set: { gtin, gs1DigitalLink: true }, $unset: { 'identifier_printed_amounts.gs1dl': '' } });
        // Only the product's own GTIN barcode (the old 456… one); shop-
        // internal numbers (starting with 2) stay as they are.
        const own = await ids.findOne({ product_id: p._id, source_type: 'barcode', raw_value: { $in: [String(p.gtin || '').slice(1), ean13] } })
          || await ids.findOne({ product_id: p._id, source_type: 'barcode', raw_value: /^456/ });
        if (own && own.raw_value !== ean13) await ids.updateOne({ _id: own._id }, { $set: { raw_value: ean13, gtin: ean13 } });
      }
      // RFID: one SGTIN-96 per item (its number from the note "Item #n").
      const tags = await ids.find({ product_id: p._id, source_type: 'rfid' }).sort({ createdAt: 1, _id: 1 }).toArray();
      let k = 0;
      for (const t of tags) {
        k += 1;
        const m = /#\s*(\d+)/.exec(String(t.note || ''));
        const serial = m ? Number(m[1]) : k;
        const epc = encodeSgtin96(gtin, prefix.length, serial, 1);
        if (epc && !DRY) await ids.updateOne({ _id: t._id }, { $set: { raw_value: epc, gtin: ean13 } });
      }
      console.log(DRY ? '[dry]' : '', name, '|', p.name, '|', p.gtin, '->', gtin, '| rfid', tags.length);
    }
  }
  const gs1 = await ids.countDocuments({ source_type: 'gs1dl' });
  if (!DRY) await ids.deleteMany({ source_type: 'gs1dl' });
  console.log(DRY ? '[dry] would remove' : 'removed', gs1, 'GS1 Link identifiers (the QR codes are the GS1 Digital Links)');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
