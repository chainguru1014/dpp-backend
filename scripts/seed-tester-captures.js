/* eslint-disable no-console */
// Scan records for each house's test employee (test@<house>-demo.example,
// client 2026-12-10): about fifteen work records over the last four weeks,
// on the house's own live products and its own workflow steps, in EU
// places. Only past days, so the reference numbers of today's real captures
// never collide. Every record made here carries seededBy so it can be
// removed again.
//   node scripts/seed-tester-captures.js
//   node scripts/seed-tester-captures.js --restore     (removes them)
require('dotenv').config();
const path = require('path');
const mongoose = require('mongoose');

const { deriveEntityCode } = require(path.join(__dirname, '..', 'dist', 'utils', 'idFormat'));
const { buildDigitalLinkUrl, buildPublicProductUrl } = require(path.join(__dirname, '..', 'dist', 'utils', 'publicUrl'));

const TAG = 'tester-captures-20261210';
const PER_TESTER = 15;
// Places by a word in a workflow step's name; else the house's own city.
const CITIES = [
  ['paris', 'Paris, FR', 48.8566, 2.3522], ['lyon', 'Lyon, FR', 45.764, 4.8357], ['milan', 'Milan, IT', 45.4642, 9.19], ['milano', 'Milan, IT', 45.4642, 9.19],
  ['florence', 'Florence, IT', 43.7696, 11.2558], ['firenze', 'Florence, IT', 43.7696, 11.2558], ['como', 'Como, IT', 45.8081, 9.0852], ['biella', 'Biella, IT', 45.5629, 8.0583],
  ['prato', 'Prato, IT', 43.8777, 11.1022], ['arezzo', 'Arezzo, IT', 43.4633, 11.8796], ['santa croce', 'Santa Croce sull’Arno, IT', 43.7167, 10.7833],
  ['copenhagen', 'Copenhagen, DK', 55.6761, 12.5683], ['københavn', 'Copenhagen, DK', 55.6761, 12.5683], ['frankfurt', 'Frankfurt, DE', 50.1109, 8.6821],
  ['hamburg', 'Hamburg, DE', 53.5511, 9.9937], ['amsterdam', 'Amsterdam, NL', 52.3676, 4.9041], ['rotterdam', 'Rotterdam, NL', 51.9244, 4.4777],
  ['antwerp', 'Antwerp, BE', 51.2194, 4.4025], ['brussels', 'Brussels, BE', 50.8503, 4.3517], ['madrid', 'Madrid, ES', 40.4168, -3.7038], ['vienna', 'Vienna, AT', 48.2082, 16.3738],
];
const HOME = {
  'Maison Aurèle SAS': ['Paris, FR', 48.8566, 2.3522],
  'Vellacorte S.p.A.': ['Milan, IT', 45.4642, 9.19],
  'Nerovanta S.r.l.': ['Florence, IT', 43.7696, 11.2558],
  'Linde & Vey ApS': ['Copenhagen, DK', 55.6761, 12.5683],
};
const DEVICES = [{ model: 'iPhone 16 Pro', os: 'iOS', osVersion: '26.1' }, { model: 'Pixel 9', os: 'Android', osVersion: '16' }];

let seed = 20261210;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const placeOf = (entity, company) => {
  const e = String(entity || '').toLowerCase();
  const hit = CITIES.find(([k]) => e.includes(k));
  const [address, lat, lng] = hit ? hit.slice(1) : (HOME[company] || ['Frankfurt, DE', 50.1109, 8.6821]);
  return { latitude: Math.round((lat + (rnd() - 0.5) * 0.02) * 1e4) / 1e4, longitude: Math.round((lng + (rnd() - 0.5) * 0.02) * 1e4) / 1e4, accuracy: 10 + Math.round(rnd() * 25), address };
};
const pad = (n) => String(n).padStart(2, '0');

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const caps = db.collection('capturerecords');
  if (process.argv.includes('--restore')) {
    const r = await caps.deleteMany({ seededBy: TAG });
    console.log('removed', r.deletedCount, 'records');
    await mongoose.disconnect();
    return;
  }
  if (await caps.countDocuments({ seededBy: TAG })) { console.log('already seeded; run --restore first to seed again'); await mongoose.disconnect(); return; }

  const testers = await db.collection('employees').find({ email: /^test@.+-demo\.example$/i }).toArray();
  for (const t of testers) {
    const company = await db.collection('companies').findOne({ _id: t.company_id });
    const steps = (company && company.processSteps) || [];
    const products = await db.collection('products').find({ company_id: t.company_id, is_deleted: { $ne: true } }).toArray();
    if (!company || !steps.length || !products.length) { console.log('skip', t.email, '(no live products or workflow steps)'); continue; }
    const docs = [];
    const seqs = {};
    // Fifteen moments on past working days (1–28 days ago), in order.
    const moments = [];
    while (moments.length < PER_TESTER) {
      const ago = 1 + Math.floor(rnd() * 28);
      const d = new Date(Date.now() - ago * 86400000);
      if (d.getUTCDay() === 0) continue; // no Sundays
      d.setUTCHours(7 + Math.floor(rnd() * 9), Math.floor(rnd() * 60), Math.floor(rnd() * 60), 0); // 08:00–17:00 CET
      moments.push(d);
    }
    moments.sort((a, b) => a - b);
    for (const at of moments) {
      const stepIndex = Math.floor(rnd() * steps.length);
      const step = steps[stepIndex];
      const p = pick(products);
      const codes = await db.collection('qrcodes').find({ product_id: p._id }).project({ qrcode_id: 1 }).limit(40).toArray();
      const qrcodeId = codes.length ? String(pick(codes).qrcode_id) : '1';
      const kindRoll = rnd();
      let identifierType = 'qr';
      let rawValue = p.gtin ? buildDigitalLinkUrl(p.gtin, qrcodeId) : buildPublicProductUrl(String(p._id), qrcodeId);
      if (kindRoll > 0.65) {
        const tag = await db.collection('productidentifiers').findOne({ product_id: p._id, source_type: 'rfid' });
        if (tag) { identifierType = 'rfid'; rawValue = tag.raw_value; }
      } else if (kindRoll > 0.5) {
        const bc = await db.collection('productidentifiers').findOne({ product_id: p._id, source_type: 'barcode', raw_value: String(p.gtin || '').slice(1) });
        if (bc) { identifierType = 'barcode'; rawValue = bc.raw_value; }
      }
      const local = new Date(at.getTime() + 3600000); // CET day
      const dateKey = `${local.getUTCFullYear()}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}`;
      const key = `${stepIndex}:${dateKey}`;
      const existing = seqs[key] != null ? seqs[key] : await caps.countDocuments({ company_id: t.company_id, stepIndex, dateKey });
      const seq = existing + 1;
      seqs[key] = seq;
      const refCode = deriveEntityCode(step.entity);
      const image = Array.isArray(p.images) && p.images[0] ? String(p.images[0]) : '';
      docs.push({
        location: placeOf(step.entity, company.name),
        device: pick(DEVICES),
        stepEntity: step.entity || '',
        stepType: step.type || '',
        refCode,
        rawValue,
        identifierType,
        // No photo: nobody took one, and a catalogue photo here showed up in
        // Work records as if the camera had (client 2026-12-16).
        imagePath: '',
        productId: String(p._id),
        qrcodeId: identifierType === 'barcode' ? '' : qrcodeId,
        productImage: image,
        terminalId: t.terminalId || '',
        workerLabel: t.name || (t.email ? t.email.split('@')[0] : 'Tester'),
        flagged: false,
        company_id: t.company_id,
        employee_id: t._id,
        stepIndex,
        seq,
        dateKey,
        refNumber: `${refCode}-${stepIndex + 1}-${dateKey}-${String(seq).padStart(3, '0')}`,
        capturedAt: at,
        createdAt: at,
        updatedAt: at,
        seededBy: TAG,
        __v: 0,
      });
    }
    // One record marked for review, as a supervisor would see in practice.
    if (docs.length > 3) docs[docs.length - 3].flagged = true;
    await caps.insertMany(docs);
    const kinds = docs.reduce((m, d) => { m[d.identifierType] = (m[d.identifierType] || 0) + 1; return m; }, {});
    console.log(t.email, company.name, docs.length, 'records', JSON.stringify(kinds));
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
