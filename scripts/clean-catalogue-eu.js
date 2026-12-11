/* eslint-disable no-console */
// Catalogue clean-up (client 2026-12-11): "all product details good for the EU,
// all codes generated correctly, all logs from available staff/consumers, and
// unavailable or incorrect logs and codes removed".
//
//  Products (live)  Biker Jacket size text and care guide (an unrelated
//                   screenshot had replaced it), the dress's old Ashcombe style
//                   number, road distances from Milan / Prato / Fermo made
//                   consistent with the other pieces.
//  Codes (live)     every code under the product's own company; test PMCs
//                   with made-up "2…" barcodes or id.gs1.org links using the old
//                   Japanese 456 GTINs removed; empty PMCs removed; unpaired
//                   RFID tags joined to the item their EPC serial names; GS1
//                   Digital Link and barcode records carry the current GTIN;
//                   the house holds every item that no consumer owns.
//  Hidden products  their codes and logs are removed (the products stay hidden;
//                   code counts set to 0).
//  People           records of deleted consumer accounts removed; duplicate
//                   "passport updated" notices merged; phone sign-in records
//                   of deleted accounts dropped.
// The employee audit log is never touched (it is a hash chain).
//
// Back up first (mongodump of every collection named in TOUCHED), then:
//   node scripts/clean-catalogue-eu.js --dry   (counts only)
//   node scripts/clean-catalogue-eu.js
require('dotenv').config();
const path = require('path');
const mongoose = require('mongoose');
const { buildDigitalLinkUrl } = require(path.join(__dirname, '..', 'dist', 'utils', 'publicUrl'));

const DRY = process.argv.includes('--dry');
const TOUCHED = ['products', 'qrcodes', 'serials', 'securityqrcodes', 'pmcs', 'pmcidentifiers', 'productidentifiers', 'scanrecords',
  'capturerecords', 'productholdings', 'ownershiptransfers', 'albumitems', 'cartitems', 'productreactions', 'purchasehistories',
  'circularrequests', 'shipmentmanifests', 'inspectionrecords', 'notifications', 'followedbrands', 'recommendationcaches', 'appdevices'];

// SGTIN-96 EPC → { gtin (14 digits), serial }; null when it is not one.
const decodeSgtin = (hex) => {
  if (!/^30[0-9A-F]{22}$/i.test(hex || '')) return null;
  const b = BigInt(`0x${hex}`).toString(2).padStart(96, '0');
  const part = parseInt(b.slice(11, 14), 2);
  const P = { 0: [40, 12, 4, 1], 1: [37, 11, 7, 2], 2: [34, 10, 10, 3], 3: [30, 9, 14, 4], 4: [27, 8, 17, 5], 5: [24, 7, 20, 6], 6: [20, 6, 24, 7] }[part];
  if (!P) return null;
  const cp = String(parseInt(b.slice(14, 14 + P[0]), 2)).padStart(P[1], '0');
  const ir = String(parseInt(b.slice(14 + P[0], 14 + P[0] + P[2]), 2)).padStart(P[3], '0');
  const body = ir[0] + cp + ir.slice(1);
  const sum = body.split('').reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return { gtin: body + String((10 - (sum % 10)) % 10), serial: parseInt(b.slice(58), 2) };
};

// Road distance from a workshop to the Frankfurt DC, as the other pieces use.
const ROAD_KM = { 'Milan, Italy': 690, 'Prato, Italy': 990, 'Fermo, Italy': 1260 };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const C = (n) => db.collection(n);
  const S = (v) => (v == null ? '' : String(v));
  const log = {};
  const note = (k, n) => { log[k] = (log[k] || 0) + (n || 0); };
  const del = async (name, filter, label) => {
    const n = await C(name).countDocuments(filter);
    if (!DRY && n) await C(name).deleteMany(filter);
    note(label || `delete ${name}`, n);
  };
  const upd = async (name, filter, update, label) => {
    const n = await C(name).countDocuments(filter);
    if (!DRY && n) await C(name).updateMany(filter, update);
    note(label || `update ${name}`, n);
  };

  const all = await C('products').find({}).toArray();
  const live = all.filter((p) => !p.is_deleted);
  const hidden = all.filter((p) => p.is_deleted);
  const hiddenIds = hidden.map((p) => p._id);
  const hiddenStr = hiddenIds.map(S);
  const userIds = (await C('users').find({}).project({ _id: 1 }).toArray()).map((u) => u._id);
  const userStr = new Set(userIds.map(S));
  const empStr = new Set((await C('employees').find({}).project({ _id: 1 }).toArray()).map((e) => S(e._id)));
  const compStr = new Set((await C('companies').find({}).project({ _id: 1 }).toArray()).map((c) => S(c._id)));

  // ── 1. Product details ──
  for (const p of live) {
    const set = {};
    if (p.skuStyleNumber === 'VLC-LJ-BK01') {
      if (p.size !== '38 / 40 / 42 / 44 / 46') { set.size = '38 / 40 / 42 / 44 / 46'; set['materialSize.size'] = '38 / 40 / 42 / 44 / 46'; }
      const docs = (p.documents || []).map((d) => (d.kind === 'care-guide' && !/\.pdf$/i.test(d.fileUrl) ? { ...d, fileUrl: 'doc-vlc-lj-bk01-care-guide.pdf' } : d));
      if (JSON.stringify(docs) !== JSON.stringify(p.documents)) set.documents = docs;
    }
    if (p.skuStyleNumber === 'ASR-DR-GR02') set.skuStyleNumber = 'AUR-DR-GR11';
    const te = p.traceabilityEsg || {};
    const km = ROAD_KM[te.madeIn];
    const was = Number(String(te.distance || '').replace(/[^\d]/g, ''));
    if (km && was && was !== km) {
      const scale = (s) => String(s || '').replace(/([\d.]+)(\s*kg)/, (m0, n, u) => `${(Number(n) * km / was).toFixed(2)}${u}`);
      set['traceabilityEsg.distance'] = `${km.toLocaleString('en-US')} km`;
      set['traceabilityEsg.co2Transportation'] = scale(te.co2Transportation);
      if (te.route) set['traceabilityEsg.route.emissions'] = scale(te.route.emissions);
    }
    if (Object.keys(set).length) {
      console.log('product', p.name, JSON.stringify(set).slice(0, 300));
      if (!DRY) await C('products').updateOne({ _id: p._id }, { $set: set });
      note('products updated', 1);
    }
  }

  // ── 2. Codes of the live products ──
  for (const p of live) {
    const pid = p._id;
    const ean13 = String(p.gtin || '').slice(1);
    await upd('qrcodes', { product_id: pid, company_id: { $ne: p.company_id } }, { $set: { company_id: p.company_id } }, 'qrcodes moved to the product company');
    await upd('serials', { product_id: pid, company_id: { $ne: p.company_id } }, { $set: { company_id: p.company_id } }, 'serials moved to the product company');

    const pmcs = await C('pmcs').find({ product_id: pid }).toArray();
    const idents = await C('pmcidentifiers').find({ pmc_id: { $in: pmcs.map((x) => x._id) } }).toArray();
    const identsOf = (x) => idents.filter((i) => S(i.pmc_id) === S(x._id));
    const itemPmc = new Map(pmcs.filter((x) => x.qrcode_id != null).map((x) => [x.qrcode_id, x]));

    for (const x of pmcs.filter((y) => y.qrcode_id == null)) {
      const ids = identsOf(x);
      const junk = !ids.length
        || ids.some((i) => i.source_type === 'gs1dl' && /id\.gs1\.org/.test(i.raw_value))
        || ids.some((i) => i.source_type === 'barcode' && i.raw_value !== ean13);
      if (junk) {
        if (!DRY) {
          await C('pmcidentifiers').deleteMany({ pmc_id: x._id });
          await C('pmcs').deleteOne({ _id: x._id });
          for (const i of ids) await C('productidentifiers').deleteMany({ product_id: pid, source_type: i.source_type, raw_value: i.raw_value });
        }
        note('test PMCs removed (empty, made-up barcode or old-GTIN GS1 link)', 1);
        note('  their product identifiers', ids.length);
        continue;
      }
      // An RFID tag registered without an item: join it to the item its EPC serial names.
      const rf = ids.find((i) => i.source_type === 'rfid');
      const d = rf && decodeSgtin(rf.raw_value);
      if (rf && d && d.gtin === p.gtin && itemPmc.has(d.serial)) {
        const target = itemPmc.get(d.serial);
        if (identsOf(target).some((i) => i.source_type === 'rfid')) { note('RFID tag NOT paired: item already has a tag', 1); continue; }
        if (!DRY) {
          await C('pmcidentifiers').updateMany({ pmc_id: x._id }, { $set: { pmc_id: target._id } });
          await C('pmcs').deleteOne({ _id: x._id });
          await C('productidentifiers').updateMany({ product_id: pid, source_type: 'rfid', raw_value: rf.raw_value }, { $set: { note: `Item #${d.serial}` } });
        }
        note('RFID tags joined to their item', 1);
      }
    }
    // PMCs and their GS1 data carry the product's company and current GTIN.
    await upd('pmcs', { product_id: pid, company_id: { $ne: p.company_id } }, { $set: { company_id: p.company_id } }, 'PMCs moved to the product company');
    for (const i of idents) {
      const x = pmcs.find((y) => S(y._id) === S(i.pmc_id));
      if (i.source_type === 'gs1dl' && x.qrcode_id != null && !/id\.gs1\.org/.test(i.raw_value)) {
        const url = buildDigitalLinkUrl(p.gtin, x.qrcode_id);
        if (i.raw_value !== url || (i.gs1 && i.gs1.gtin !== p.gtin)) {
          if (!DRY) await C('pmcidentifiers').updateOne({ _id: i._id }, { $set: { raw_value: url, 'gs1.gtin': p.gtin, 'gs1.serial': String(x.qrcode_id) } });
          note('GS1 Digital Link records given the current GTIN', 1);
        }
      } else if (i.source_type === 'barcode' && i.raw_value === ean13 && i.gs1 && i.gs1.gtin && i.gs1.gtin !== p.gtin) {
        if (!DRY) await C('pmcidentifiers').updateOne({ _id: i._id }, { $set: { 'gs1.gtin': p.gtin } });
        note('care-label barcode records given the current GTIN', 1);
      }
    }
    // Registered tags/barcodes: product company, and the GTIN the code itself carries.
    await upd('productidentifiers', { product_id: pid, company_id: { $ne: p.company_id } }, { $set: { company_id: p.company_id } }, 'product identifiers moved to the product company');
    for (const pi of await C('productidentifiers').find({ product_id: pid }).toArray()) {
      let g = '';
      if (pi.source_type === 'barcode' && pi.raw_value === ean13) g = ean13;
      if (pi.source_type === 'rfid') { const d = decodeSgtin(pi.raw_value); if (d) g = d.gtin.slice(1); if (d && d.gtin !== p.gtin) note(`RFID tags whose EPC carries another GTIN (${p.name}, kept: physical tags)`, 1); }
      if (g && pi.gtin !== g) { if (!DRY) await C('productidentifiers').updateOne({ _id: pi._id }, { $set: { gtin: g } }); note('product identifiers given the GTIN their code carries', 1); }
    }
    // The house holds every item no consumer owns.
    const userHeld = (await C('productholdings').find({ product_id: pid, 'owner.kind': 'User', 'owner.id': { $in: userIds } }).toArray()).reduce((s, h) => s + (h.quantity || 0), 0);
    const want = Math.max(0, (p.total_minted_amount || 0) - userHeld);
    const h = await C('productholdings').findOne({ product_id: pid, 'owner.kind': 'Company', 'owner.id': p.company_id });
    if (h && h.quantity !== want) { if (!DRY) await C('productholdings').updateOne({ _id: h._id }, { $set: { quantity: want } }); note('house holdings set to items not owned by consumers', 1); }
    await del('productholdings', { product_id: pid, 'owner.kind': 'Company', 'owner.id': { $ne: p.company_id } }, 'holdings of another company removed');
  }

  // ── 3. Codes and logs of hidden (unavailable) products ──
  const byHidden = { product_id: { $in: hiddenIds } };
  const hPmc = await C('pmcs').find(byHidden).project({ _id: 1 }).toArray();
  await del('pmcidentifiers', { pmc_id: { $in: hPmc.map((x) => x._id) } }, 'hidden products: PMC identifiers');
  for (const n of ['qrcodes', 'serials', 'securityqrcodes', 'pmcs', 'productidentifiers', 'scanrecords', 'productholdings', 'ownershiptransfers',
    'albumitems', 'cartitems', 'productreactions', 'purchasehistories', 'circularrequests', 'shipmentmanifests']) {
    await del(n, byHidden, `hidden products: ${n}`);
  }
  const hMan = await C('shipmentmanifests').find(byHidden).project({ _id: 1 }).toArray();
  await del('inspectionrecords', { manifest_id: { $in: hMan.map((x) => x._id) } }, 'hidden products: inspectionrecords');
  await del('capturerecords', { productId: { $in: hiddenStr } }, 'hidden products: staff work records');
  await del('notifications', { 'data.productId': { $in: [...hiddenStr, ...hiddenIds] } }, 'hidden products: notifications');
  await upd('products', { _id: { $in: hiddenIds }, $or: [{ total_minted_amount: { $gt: 0 } }, { printed_amount: { $gt: 0 } }, { security_printed_amount: { $gt: 0 } }] },
    { $set: { total_minted_amount: 0, printed_amount: 0, security_printed_amount: 0 } }, 'hidden products: code counts set to 0');

  // ── 4. Logs of people who no longer exist / wrong-company staff ──
  for (const n of ['scanrecords', 'albumitems', 'cartitems', 'productreactions', 'purchasehistories', 'circularrequests', 'followedbrands']) {
    await del(n, { user_id: { $nin: userIds } }, `deleted consumers: ${n}`);
  }
  await del('productholdings', { 'owner.kind': 'User', 'owner.id': { $nin: userIds } }, 'deleted consumers: productholdings');
  await del('ownershiptransfers', { 'to_owner.kind': 'User', 'to_owner.id': { $nin: [...userIds, null] } }, 'deleted consumers: ownershiptransfers');
  const visibleBrands = (await C('brands').find({ hidden: { $ne: true } }).toArray()).map((b) => b.name);
  await del('followedbrands', { brandName: { $nin: visibleBrands } }, 'follows of hidden brands');
  await del('notifications', { 'recipient.kind': 'User', 'recipient.id': { $nin: [...userIds, null] } }, 'deleted consumers: notifications');
  await del('recommendationcaches', { userId: { $nin: ['', ...userIds.map(S)] } }, 'deleted consumers: recommendation caches');
  await del('recommendationcaches', { ids: { $in: hiddenStr } }, 'recommendation caches listing hidden products');
  const caps = await C('capturerecords').find({}).toArray();
  const empCo = new Map((await C('employees').find({}).toArray()).map((e) => [S(e._id), S(e.company_id)]));
  const prodCo = new Map(all.map((p) => [S(p._id), S(p.company_id)]));
  const badCaps = caps.filter((c) => !empStr.has(S(c.employee_id)) || empCo.get(S(c.employee_id)) !== S(c.company_id) || (c.productId && prodCo.get(c.productId) !== S(c.company_id)));
  await del('capturerecords', { _id: { $in: badCaps.map((c) => c._id) } }, 'staff work records by missing / other-company staff');

  // One "passport updated" notice per person and product (the newest).
  const lc = await C('notifications').find({ type: 'lifecycle_updated' }).sort({ createdAt: -1, _id: -1 }).toArray();
  const seen = new Set();
  const dupes = lc.filter((n) => { const k = `${S(n.recipient && n.recipient.id)}|${S(n.data && n.data.productId)}`; if (seen.has(k)) return true; seen.add(k); return false; });
  await del('notifications', { _id: { $in: dupes.map((n) => n._id) } }, 'duplicate "passport updated" notices');

  // Phone sign-in records: drop accounts that no longer exist.
  const actorOk = (a) => (a.actorKind === 'User' ? userStr.has(S(a.actorId)) : a.actorKind === 'Employee' ? empStr.has(S(a.actorId)) : compStr.has(S(a.actorId)));
  for (const d of await C('appdevices').find({}).toArray()) {
    const accounts = (d.accounts || []).filter(actorOk);
    if (accounts.length === (d.accounts || []).length && (!d.lastActorId || actorOk({ actorKind: d.lastActorKind, actorId: d.lastActorId }))) continue;
    if (!accounts.length) { if (!DRY) await C('appdevices').deleteOne({ _id: d._id }); note('phone sign-in records of deleted accounts removed', 1); continue; }
    const last = accounts.slice().sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt))[0];
    if (!DRY) await C('appdevices').updateOne({ _id: d._id }, { $set: { accounts, lastActorId: last.actorId, lastActorKind: last.actorKind } });
    note('phone sign-in records cleaned of deleted accounts', 1);
  }

  console.log(DRY ? '\nDRY RUN — nothing changed' : '\nAPPLIED');
  Object.entries(log).forEach(([k, v]) => console.log(String(v).padStart(6), k));
  console.log('collections touched:', TOUCHED.join(' '));
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
