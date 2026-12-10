/* eslint-disable no-console */
// The five women's pieces with the weakest photo sets (2026-12-10 audit)
// get new free-licence Pexels studio shoots, on the one #F5F3EF backdrop,
// with three new showcase videos and new documents each. Where the new
// shoot shows a different garment, the piece follows its photos (name,
// colour, materials, care):
//   Black Nappa Leather Shorts       -> Black Nappa Leather Corset (Vellacorte)
//   Black Leather Corset Top         -> Ivory Crepe Wrap Blouse (Nerovanta)
//   Ivory Silk Charmeuse Shirt       -> White Poplin Oversized Shirt (Linde & Vey)
//   Olive Wide-Leg Trousers          -> Cream Pleated Wool Trousers (Linde & Vey)
//   Black Wool Crepe Flared Trousers -> Black Wool Crepe Trousers (Nerovanta)
// Files must already be in dist/uploads (bg-<slug>-n.jpg, vid-<slug>-n.mp4/.jpg,
// doc-<sku>-<kind>-b.pdf). Sources: replace-weak-womens-sets-sources.txt.
// Saved copies of the pieces in favourites and carts follow too.
//   node scripts/replace-weak-womens-sets.js
//   node scripts/replace-weak-womens-sets.js --restore <backup.json>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'replace-weak-womens-sets-data.json'), 'utf8'));
const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const CERT = {
  OEKO: { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' },
  RWS: { title: 'Responsible Wool Standard (RWS)', issuer: 'Textile Exchange', content: 'The wool comes from farms that care for their animals and their land.', validUntil: '2027-06-30' },
  GOTS: { title: 'Global Organic Textile Standard (GOTS)', issuer: 'Global Standard gGmbH', content: 'The cotton is certified organic from field to finished fabric.', validUntil: '2027-05-31' },
};
const DOC_META = {
  'care-guide': { title: 'Care and repair guide', note: 'Everyday care, storage and repairs' },
  safety: { title: 'Product safety information', note: 'Manufacturer, use and contact (GPSR)' },
  composition: { title: 'Fibre composition statement', note: 'Fibres and percentages (EU 1007/2011)' },
};
// Backup file: ids and dates kept as {$oid} / {$date}.
const toPlain = (v) => (v instanceof mongoose.Types.ObjectId || (v && v._bsontype && /^ObjectI[dD]$/.test(v._bsontype)) ? { $oid: String(v) }
  : v instanceof Date ? { $date: v.toISOString() }
    : Array.isArray(v) ? v.map(toPlain)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)])) : v);
const fromPlain = (v) => (Array.isArray(v) ? v.map(fromPlain)
  : v && typeof v === 'object' ? (v.$oid ? new mongoose.Types.ObjectId(v.$oid) : v.$date ? new Date(v.$date) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromPlain(x)]))) : v);

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const col = (n) => db.collection(n);
  const at = process.argv.indexOf('--restore');
  if (at > 0) {
    const b = fromPlain(JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8')));
    for (const [name, docs] of Object.entries(b)) for (const d of docs) await col(name).replaceOne({ _id: d._id }, d, { upsert: true });
    console.log('restored', Object.entries(b).map(([n, d]) => `${n} ${d.length}`).join(', '));
    await mongoose.disconnect();
    return;
  }
  // Every file in place first.
  const missing = [];
  DATA.forEach((d) => [...d.images, ...d.videos.flatMap((v) => [v.url, v.poster]), ...Object.values(d.docs)].forEach((f) => { if (!fs.existsSync(path.join(UPLOADS, f))) missing.push(f); }));
  if (missing.length) throw new Error(`files missing in dist/uploads: ${missing.join(', ')}`);

  const ids = DATA.map((d) => new mongoose.Types.ObjectId(d._id));
  const products = await col('products').find({ _id: { $in: ids } }).toArray();
  if (products.length !== DATA.length) throw new Error(`found ${products.length} of ${DATA.length} products`);
  const idStrings = ids.map(String);
  const snapQuery = { $or: [{ product_id: { $in: ids } }, { product_id: { $in: idStrings } }] };
  const albums = await col('albumitems').find(snapQuery).toArray();
  const carts = await col('cartitems').find(snapQuery).toArray();
  const file = path.join(process.env.HOME || '.', `backup-womens-sets-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(toPlain({ products, albumitems: albums, cartitems: carts })));
  console.log('backup', file);

  for (const d of DATA) {
    const p = products.find((x) => String(x._id) === d._id);
    const house = (p.documents || [])[0]?.issuer || p.brandInfo?.name || '';
    const set = {
      name: d.name, model: d.model, detail: d.detail, aboutProduct: d.aboutProduct, productType: d.productType,
      color: d.color, colorHex: d.colorHex, price: d.price, skuStyleNumber: d.skuStyleNumber,
      images: d.images, videos: d.videos,
      documents: ['care-guide', 'safety', 'composition'].map((kind) => ({ ...DOC_META[kind], kind, issuer: house, date: '2026-12-10', fileUrl: d.docs[kind] })),
    };
    Object.entries(d.facts || {}).forEach(([k, v]) => { set[`detailFacts.${k}`] = v; });
    if (d.materials) {
      set['materialSize.materials'] = d.materials.map(([material, percent, origin]) => ({ _id: new mongoose.Types.ObjectId(), material, percent, origin, icon: '', required: false, certificate: '' }));
      set['traceabilityEsg.materialOrigins'] = d.materials.map(([material, , origin, companyName]) => ({ _id: new mongoose.Types.ObjectId(), material, country: origin, companyName, icon: '' }));
    }
    if (d.care) {
      set['maintenance.iconIds'] = d.care.iconIds;
      set['maintenance.description'] = d.care.description;
      set['maintenance.tips'] = d.care.tips;
    }
    if (d.certs) set.certifications = d.certs.map((k) => CERT[k]);
    await col('products').updateOne({ _id: p._id }, { $set: set });
    // Saved copies (favourites, cart) show the new name and photo.
    for (const name of ['albumitems', 'cartitems']) {
      await col(name).updateMany({ $or: [{ product_id: p._id }, { product_id: String(p._id) }], productSnapshot: { $exists: true } },
        { $set: { 'productSnapshot.name': d.name, 'productSnapshot.images': d.images, 'productSnapshot.image': d.images[0] } });
    }
    console.log(`${d.oldName} -> ${d.name}: ${d.images.length} photos, 3 videos, 3 documents`);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
