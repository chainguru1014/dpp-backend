/* eslint-disable no-console */
// Blue High-Waisted Wide-Leg Jeans (client 2026-12-11): every detail and log
// made correct and EU-ready.
//  - Passport: women's high-rise wide-leg jeans by Nerovanta (Florence), IT
//    sizes 38–46, the house's own GS1 prefix and style number, Nerovanta
//    atelier services, no US shop links, new documents (doc-nrv-jn-bl05-*).
//  - Logs: consumer snapshots renamed, outdated / duplicate "passport
//    updated" notices removed, a saved item of a non-consumer account
//    removed, two scans without a place given an EU city, RFID tags 1–4
//    paired with items 1–4, the house holding its 10 items, and the items'
//    journey recorded by the Nerovanta Supervisor and Tester.
// Everything changed is backed up first; --restore <backup> puts it back.
//   node scripts/fix-denim-jeans.js
//   node scripts/fix-denim-jeans.js --restore ~/backup-20261211-denim-jeans.json
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');

const { deriveEntityCode } = require(path.join(__dirname, '..', 'dist', 'utils', 'idFormat'));
const { buildDigitalLinkUrl } = require(path.join(__dirname, '..', 'dist', 'utils', 'publicUrl'));

const TAG = 'denim-jeans-20261211';
const PRODUCT_ID = '6ad76d79c5e62920bc172b68';
const NEROVANTA = '6b184c7b88f4d8ebc0ac0989';
const SUPERVISOR = 'admin@nerovanta-demo.example';
const TESTER = 'test@nerovanta-demo.example';
const SKU = 'NRV-JN-BL05';
const NAME = 'Blue High-Waisted Wide-Leg Jeans';

// GTIN-14 check digit (GS1 mod 10).
const gtin14 = (body13) => {
  const sum = body13.split('').reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body13 + String((10 - (sum % 10)) % 10);
};

const SERVICE = { partnerName: 'Nerovanta Atelier', url: '', email: 'service@nerovanta-demo.example', phone: '+39 055 000 2019', acceptRequests: true, enabled: true };
const productSet = (gtin, old) => {
  const stock = (old.sizes || []).slice(0, 5);
  const sizes = ['38', '40', '42', '44', '46'].map((label, i) => ({ label, floor: stock[i] ? stock[i].floor : 8, back: stock[i] ? stock[i].back : 4 }));
  const materials = [
    { origin: 'Thessaly, Greece', icon: '', required: false, certificate: '', material: 'Cotton', percent: 98 },
    { origin: 'Lombardy, Italy', icon: '', required: false, certificate: '', material: 'Elastane', percent: 2 },
  ];
  return {
    model: 'Cotton denim · high waist, wide leg',
    productType: "Women's jeans",
    detail: 'Medium-blue cotton denim with a touch of stretch\nHigh waist, wide full-length leg\nFive-pocket styling\nZip fly with a metal shank button\nReinforced seams',
    aboutProduct: 'High-waisted jeans with a wide, full-length leg, cut from medium-blue cotton denim with a touch of stretch for comfort. Classic five-pocket styling, a zip fly with a metal shank button and reinforced seams. Made in Florence from cotton grown in Greece.',
    detailFacts: {
      material: '98% cotton, 2% elastane',
      fit: 'High waist, wide leg',
      wash: 'Machine wash 30 °C, inside out',
      durability: 'Hems, seams and zips repaired in our atelier',
      traceableIdentity: 'Traceable',
    },
    color: 'Medium Blue',
    size: '38 / 40 / 42 / 44 / 46',
    sizeSystem: 'IT',
    sizes,
    'materialSize.size': '38 / 40 / 42 / 44 / 46',
    'materialSize.materials': materials,
    skuStyleNumber: SKU,
    gtin,
    gs1DigitalLink: true,
    price: 390,
    currency: 'EUR',
    purchaseUrl: '',
    disposal: { repairUrl: '', reuseUrl: '', rentalUrl: '', disposeUrl: '' },
    current_owner: { kind: 'Company', id: new mongoose.Types.ObjectId(NEROVANTA) },
    maintenance: {
      iconIds: ['wash_30', 'bleach_no', 'tumble_dry_no', 'dry_line', 'iron_med'],
      description: 'Machine wash at 30 °C, inside out, with similar colours. Dry on a line.',
      tips: [
        'Wash inside out at 30 °C with similar colours',
        'Do not bleach',
        'Do not tumble dry; dry on a line',
        'Iron inside out at a medium temperature',
        'Wash less often to keep the colour and save water',
      ],
    },
    traceabilityEsg: {
      madeIn: 'Florence, Italy',
      originCountry: 'Italy',
      materialOrigins: [
        { country: 'Thessaly, Greece', icon: '', material: 'Cotton', companyName: 'Thessaly cotton growers' },
        { country: 'Lombardy, Italy', icon: '', material: 'Elastane', companyName: 'Lombardy yarn works' },
      ],
      shippingLog: 'Shipped from Florence, Italy to Frankfurt, Germany',
      distance: '1,050 km',
      co2Production: '16 kg CO₂e',
      co2Transportation: '0.25 kg CO₂e',
      route: { origin: 'Florence, Italy', destination: 'Frankfurt, Germany', mode: 'Road', emissions: '0.25 kg CO₂e' },
    },
    sustainabilityImpact: { co2Avoided: '3.1 kg CO₂e', waterSaved: '1,200 litres', energySaved: '5 kWh (renewable power)', items: [] },
    certifications: [{
      icon: '', title: 'Better Cotton', issuer: 'Better Cotton', number: '', fileUrl: '', validUntil: '2027-06-30',
      content: 'The cotton comes from farms working to use less water and fewer chemicals.',
    }],
    documents: [
      { title: 'Care and repair guide', note: 'Everyday care, washing and repairs', kind: 'care-guide', issuer: 'Nerovanta', date: '2026-12-11', fileUrl: 'doc-nrv-jn-bl05-care-guide.pdf' },
      { title: 'Product safety information', note: 'Manufacturer, use and contact (GPSR)', kind: 'safety', issuer: 'Nerovanta', date: '2026-12-11', fileUrl: 'doc-nrv-jn-bl05-safety.pdf' },
      { title: 'Fibre composition statement', note: 'Fibres and percentages (EU 1007/2011)', kind: 'composition', issuer: 'Nerovanta', date: '2026-12-11', fileUrl: 'doc-nrv-jn-bl05-composition.pdf' },
    ],
    videos: (old.videos || []).map((v) => ({
      ...v,
      description: /7764684/.test(v.url) ? 'The denim up close' : /9687457/.test(v.url) ? 'Worn on a city walk' : v.description,
    })),
    circularity: {
      repair: {
        ...SERVICE,
        summary: 'Hems, seams, zips and buttons repaired by our atelier, so your jeans last for years.',
        steps: [
          'Send a repair request here and tell us what needs doing.',
          'We reply within 2 working days with a quote and a prepaid box.',
          'Our atelier repairs the jeans by hand.',
          'They come back to you, ready to wear.',
        ],
        cost: 'Hemming from €25; repairs from €35',
        time: '1–2 weeks',
        note: 'Every repair is recorded in the passport.',
      },
      resell: {
        ...SERVICE,
        partnerName: 'Nerovanta Pre-Owned',
        summary: 'Resell them as Certified Pre-Owned: the passport proves they are genuine and shows their history.',
        steps: [
          'Send a resale request and describe the condition.',
          'We inspect and clean them and suggest a fair price.',
          'They are listed with their passport; ownership moves to the buyer.',
          'You are paid once the buyer confirms receipt.',
        ],
        cost: 'Up to 60% of the sale price',
        time: 'Paid within 5 days of the sale',
        note: 'Clean and complete, without major damage; light signs of wear are fine.',
      },
      rent: {
        ...SERVICE,
        partnerName: 'Nerovanta Rental',
        summary: 'Rent a pair for a trip or a season; cleaned and checked between every wear.',
        steps: [
          'Send a rental request with your dates and size.',
          'We confirm within 1 working day.',
          'They arrive cleaned two days before your date.',
          'Send them back in the same box.',
        ],
        cost: 'From €30 per week',
        time: '1 to 4 weeks',
        note: '',
      },
      recycle: {
        ...SERVICE,
        partnerName: 'Nerovanta take-back',
        summary: 'When they can no longer be worn, we take them back: the cotton is made into new fibre, and rivets, buttons and zips are recycled separately.',
        steps: [
          'Send a take-back request.',
          'Bring them to a boutique or post them with our prepaid label.',
          'Rivets, buttons and zips are removed; the cotton is shredded into new fibre.',
          'You receive a voucher for your next piece.',
        ],
        cost: '€40 voucher',
        time: 'Any boutique or by post',
        note: 'Please empty the pockets first.',
      },
    },
  };
};

// The items' journey on Nerovanta's workflow (Florence Atelier → … →
// Amsterdam Boutique); dates are CET working days after the 15 Sep 2026 make.
const JOURNEY = [
  { step: 0, day: '2026-09-16', hour: 9, who: SUPERVISOR, kind: 'qr', place: ['Florence, IT', 43.7696, 11.2558] },
  { step: 1, day: '2026-09-17', hour: 10, who: TESTER, kind: 'qr', place: ['Florence, IT', 43.7696, 11.2558] },
  { step: 2, day: '2026-09-18', hour: 14, who: TESTER, kind: 'rfid', place: ['Florence, IT', 43.7952, 11.1938] },
  { step: 3, day: '2026-09-21', hour: 8, who: TESTER, kind: 'rfid', place: ['Frankfurt, DE', 50.1022, 8.6902] },
  { step: 4, day: '2026-09-24', hour: 11, who: TESTER, kind: 'qr', place: ['Amsterdam, NL', 52.366, 4.9077] },
];
const DEVICES = { [SUPERVISOR]: { model: 'iPhone 16 Pro', os: 'iOS', osVersion: '26.1' }, [TESTER]: { model: 'Pixel 9', os: 'Android', osVersion: '16' } };
const EU_PLACES = [
  { country: 'Netherlands', region: 'North Holland', city: 'Amsterdam', latitude: 52.3676, longitude: 4.9041, source: 'ip' },
  { country: 'Italy', region: 'Lombardy', city: 'Milan', latitude: 45.4642, longitude: 9.19, source: 'ip' },
];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const O = (v) => new mongoose.Types.ObjectId(String(v));
  const pid = O(PRODUCT_ID);
  const col = (n) => db.collection(n);

  if (process.argv.includes('--restore')) {
    const file = process.argv[process.argv.indexOf('--restore') + 1];
    const b = JSON.parse(fs.readFileSync(file, 'utf8'), (k, v) => (v && v.$oid ? O(v.$oid) : v && v.$date ? new Date(v.$date) : v));
    await col('products').replaceOne({ _id: b.product._id }, b.product);
    for (const [name, docs] of Object.entries(b.docs)) {
      for (const d of docs) await col(name).replaceOne({ _id: d._id }, d, { upsert: true });
    }
    const caps = await col('capturerecords').deleteMany({ seededBy: TAG });
    const holds = await col('productholdings').deleteMany({ seededBy: TAG });
    console.log('restored; removed', caps.deletedCount, 'work records and', holds.deletedCount, 'holdings');
    await mongoose.disconnect();
    return;
  }
  if (await col('capturerecords').countDocuments({ seededBy: TAG })) { console.log('already applied; --restore first'); await mongoose.disconnect(); return; }

  const product = await col('products').findOne({ _id: pid });
  if (!product) throw new Error('product not found');

  // A free GTIN under Nerovanta's prefix 8059420.
  let gtin = '';
  for (let n = 9; n < 100 && !gtin; n += 1) {
    const g = gtin14(`08059420002${String(n).padStart(2, '0')}`);
    if (!(await col('products').findOne({ gtin: g, _id: { $ne: pid } }))) gtin = g;
  }
  if (!gtin) throw new Error('no free GTIN');

  const backup = { product, docs: {} };
  const keep = async (name, filter) => {
    const docs = await col(name).find(filter).toArray();
    backup.docs[name] = (backup.docs[name] || []).concat(docs);
    return docs;
  };

  // ── What gets changed, saved first ──
  const scans = await keep('scanrecords', { product_id: pid, $or: [{ 'location.country': '' }, { 'location.country': null }, { location: null }] });
  const albums = await keep('albumitems', { product_id: pid });
  const purchases = await keep('purchasehistories', { product_id: pid });
  const idents = await keep('productidentifiers', { product_id: pid });
  const notifs = await keep('notifications', { 'data.productId': { $in: [PRODUCT_ID, pid] } });
  const pmcs = await keep('pmcs', { product_id: pid });
  const pmcIdents = pmcs.length ? await keep('pmcidentifiers', { pmc_id: { $in: pmcs.map((p) => p._id) } }) : [];
  const bfile = path.join(os.homedir(), 'backup-20261211-denim-jeans.json');
  // ObjectIds and Dates kept as {$oid}/{$date} so --restore brings back the real types.
  const plain = (v) => {
    if (v instanceof Date) return { $date: v.toISOString() };
    if (v && /^ObjectI[dD]$/.test(v._bsontype || '')) return { $oid: String(v) };
    if (Array.isArray(v)) return v.map(plain);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
    return v;
  };
  fs.writeFileSync(bfile, JSON.stringify(plain(backup)));
  console.log('backup', bfile);

  // ── 1. The passport ──
  await col('products').updateOne({ _id: pid }, { $set: productSet(gtin, product) });
  const fresh = await col('products').findOne({ _id: pid });
  console.log('product updated; GTIN', gtin, 'SKU', SKU);

  // ── 2. Consumer snapshots: the current name, brand and photos ──
  const consumerIds = new Set((await col('users').find({}, { projection: { _id: 1 } }).toArray()).map((u) => String(u._id)));
  const snap = {
    name: fresh.name, model: fresh.model, detail: fresh.detail, images: fresh.images || [],
    brandInfo: { name: fresh.brandInfo.name, detail: fresh.brandInfo.detail || '', websiteUrl: fresh.brandInfo.websiteUrl || '', logoUrl: fresh.brandInfo.logoUrl || '' },
  };
  for (const a of albums) {
    if (!consumerIds.has(String(a.user_id))) { await col('albumitems').deleteOne({ _id: a._id }); console.log('removed saved item of a non-consumer account', String(a.user_id)); continue; }
    await col('albumitems').updateOne({ _id: a._id }, { $set: { productSnapshot: { ...(a.productSnapshot || {}), ...snap } } });
  }
  for (const p of purchases) await col('purchasehistories').updateOne({ _id: p._id }, { $set: { productSnapshot: { ...(p.productSnapshot || {}), ...snap } } });
  console.log('snapshots', albums.length, 'saved,', purchases.length, 'purchases');

  // ── 3. Notifications: one up-to-date "passport updated" per person ──
  const seen = new Set();
  let removedN = 0;
  for (const n of notifs.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt))) {
    if (n.type !== 'lifecycle_updated') continue;
    const who = String((n.recipient && (n.recipient.id || n.recipient.email)) || n._id);
    const stale = !String(n.message || '').includes(NAME);
    if (stale || seen.has(who)) { await col('notifications').deleteOne({ _id: n._id }); removedN += 1; } else seen.add(who);
  }
  console.log('notifications removed', removedN, 'kept', seen.size);

  // ── 4. Scans without a place: an EU city ──
  for (let i = 0; i < scans.length; i += 1) await col('scanrecords').updateOne({ _id: scans[i]._id }, { $set: { location: EU_PLACES[i % EU_PLACES.length] } });
  console.log('scans given a place', scans.length);

  // ── 5. RFID tags 1–4 paired with items 1–4 (as "Pair tags with items") ──
  const rfid = idents.filter((t) => t.source_type === 'rfid').sort((a, b) => String(a.raw_value).localeCompare(String(b.raw_value)));
  const itemPmc = new Map(pmcs.filter((p) => p.qrcode_id != null).map((p) => [Number(p.qrcode_id), p]));
  const tagOfItem = new Map();
  for (let i = 0; i < rfid.length; i += 1) {
    const item = i + 1;
    const t = rfid[i];
    await col('productidentifiers').updateOne({ _id: t._id }, { $set: { note: `Item #${item} · Impinj R700 test tag` } });
    tagOfItem.set(item, t.raw_value);
    const target = itemPmc.get(item);
    const link = pmcIdents.find((x) => String(x.raw_value).toUpperCase() === String(t.raw_value).toUpperCase());
    if (target && link && String(link.pmc_id) !== String(target._id)) {
      const oldPmc = link.pmc_id;
      await col('pmcidentifiers').updateOne({ _id: link._id }, { $set: { pmc_id: target._id } });
      const stillUsed = await col('pmcidentifiers').countDocuments({ pmc_id: oldPmc });
      const old = pmcs.find((p) => String(p._id) === String(oldPmc));
      if (!stillUsed && old && old.qrcode_id == null && !(await col('scanrecords').countDocuments({ pmc_code: old.pmc_code }))) {
        await col('pmcs').deleteOne({ _id: oldPmc });
      }
    }
  }
  console.log('tags paired', rfid.length);

  // ── 6. The house holds its items ──
  if (!(await col('productholdings').countDocuments({ product_id: pid }))) {
    const now = new Date();
    await col('productholdings').insertOne({
      owner: { id: O(NEROVANTA), email: '', name: 'Nerovanta', kind: 'Company' },
      quantity: Number(fresh.total_minted_amount) || 0, product_id: pid, createdAt: now, updatedAt: now, seededBy: TAG, __v: 0,
    });
    console.log('holding added');
  }

  // ── 7. The journey of items 1–4, recorded by the house's staff ──
  const company = await col('companies').findOne({ _id: O(NEROVANTA) });
  const steps = company.processSteps || [];
  const staff = {};
  for (const email of [SUPERVISOR, TESTER]) staff[email] = await col('employees').findOne({ email });
  const image = (fresh.images || [])[0] || '';
  const docs = [];
  const seqs = {};
  for (const leg of JOURNEY) {
    const step = steps[leg.step];
    if (!step) continue;
    for (let item = 1; item <= 4; item += 1) {
      const emp = staff[leg.who];
      const at = new Date(`${leg.day}T${String(leg.hour - 2).padStart(2, '0')}:${String(8 + item * 7).padStart(2, '0')}:${String(10 + item * 9).padStart(2, '0')}.000Z`); // CEST = UTC+2
      const dateKey = leg.day.replace(/-/g, '');
      const key = `${leg.step}:${dateKey}`;
      if (seqs[key] == null) seqs[key] = await col('capturerecords').countDocuments({ company_id: O(NEROVANTA), stepIndex: leg.step, dateKey });
      seqs[key] += 1;
      const refCode = deriveEntityCode(step.entity);
      const isRfid = leg.kind === 'rfid' && tagOfItem.get(item);
      const [address, lat, lng] = leg.place;
      docs.push({
        location: { latitude: Math.round((lat + item * 0.0003) * 1e4) / 1e4, longitude: Math.round((lng - item * 0.0002) * 1e4) / 1e4, accuracy: 12 + item * 3, address },
        device: DEVICES[leg.who],
        stepEntity: step.entity, stepType: step.type, refCode,
        rawValue: isRfid ? tagOfItem.get(item) : buildDigitalLinkUrl(gtin, String(item)),
        identifierType: isRfid ? 'rfid' : 'qr',
        imagePath: '', // no camera photo for demo records (client 2026-12-16)
        productId: PRODUCT_ID, qrcodeId: String(item), productImage: image,
        terminalId: emp.terminalId || '', workerLabel: emp.name,
        flagged: false, company_id: O(NEROVANTA), employee_id: emp._id,
        stepIndex: leg.step, seq: seqs[key], dateKey,
        refNumber: `${refCode}-${leg.step + 1}-${dateKey}-${String(seqs[key]).padStart(3, '0')}`,
        capturedAt: at, createdAt: at, updatedAt: at, seededBy: TAG, __v: 0,
      });
    }
  }
  if (docs.length) await col('capturerecords').insertMany(docs);
  console.log('work records added', docs.length);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
