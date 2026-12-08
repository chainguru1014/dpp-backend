/* eslint-disable no-console */
// EU only (client 2026-12-08: "We are targeting EU — mention EU countries
// only in all product details, all pages"). Every place outside the EU in
// the demo data moves to an EU place of the same kind:
//  - products: material origins and suppliers, made in, routes (now by road
//    to the Frankfurt DC, distance and CO2 recalculated), place names in
//    the texts; Ashcombe & Rhys moves from the UK to Ireland;
//  - companies: workflow places (Tokyo DC -> Frankfurt DC, ...);
//  - work records: step place, reference code, location;
//  - shopper scans: countries outside the EU -> EU countries.
// A backup of everything it changes is written first.
//   node scripts/make-eu-only.js
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const PLACE = {
  'Armidale, Australia': 'Extremadura, Spain', 'Ulaanbaatar, Mongolia': 'Prato, Italy', 'Inner Mongolia, China': 'Prato, Italy',
  'Izmir, Türkiye': 'Andalusia, Spain', 'Stornoway, United Kingdom': 'Donegal, Ireland', 'Giza, Egypt': 'Andalusia, Spain',
  'Sheffield, United Kingdom': 'Solingen, Germany', 'Castleford, United Kingdom': 'Kortrijk, Belgium', 'Hawick, United Kingdom': 'Donegal, Ireland',
  'Galashiels, United Kingdom': 'Galway, Ireland', 'Lubbock, United States': 'Andalusia, Spain', 'Kurashiki, Japan': 'Lombardy, Italy',
  'Harare, Zimbabwe': 'Thessaly, Greece', 'Surat, India': 'Guimarães, Portugal', 'Ahmedabad, India': 'Thessaly, Greece',
  'Colombo, Sri Lanka': 'Porto, Portugal', 'Dhaka, Bangladesh': 'Braga, Portugal', 'Shaoxing, China': 'Como, Italy',
  'Huddersfield, United Kingdom': 'Biella, Italy', 'Lancashire, United Kingdom': 'Guimarães, Portugal', 'London, United Kingdom': 'Dublin, Ireland',
  'Tokyo, Japan': 'Frankfurt, Germany', 'Kalutara, Sri Lanka': 'Porto, Portugal', 'Le Sentier, Switzerland': 'Besançon, France',
  'Biel/Bienne, Switzerland': 'Besançon, France', 'Jura, Switzerland': 'Besançon, France', 'Mendrisio, Switzerland': 'Arezzo, Italy',
};
const COUNTRY = { 'United Kingdom': 'Ireland', Japan: 'Italy', 'Sri Lanka': 'Portugal', Bangladesh: 'Portugal', China: 'Italy', India: 'Portugal', Türkiye: 'Spain', Mongolia: 'Italy', Australia: 'Spain', Egypt: 'Spain', 'United States': 'Spain', Zimbabwe: 'Greece', Switzerland: 'France' };
const SUPPLIER = {
  'Extremadura, Spain': 'Extremadura merino cooperative', 'Prato, Italy': 'Lanificio Pratese (recycled cashmere)', 'Andalusia, Spain': 'Algodón de Andalucía (cotton)',
  'Donegal, Ireland': 'Donegal tweed mill', 'Galway, Ireland': 'Galway woollen mill', 'Solingen, Germany': 'Solingen metal works', 'Kortrijk, Belgium': 'Kortrijk weaving mill',
  'Lombardy, Italy': 'Lombardy denim mill', 'Thessaly, Greece': 'Thessaly cotton growers', 'Guimarães, Portugal': 'Tecelagem do Minho', 'Porto, Portugal': 'Porto garment atelier',
  'Braga, Portugal': 'Braga garment factory', 'Como, Italy': 'Seteria Lariana', 'Biella, Italy': 'Lanificio Biellese (mill)', 'Dublin, Ireland': 'Ashcombe & Rhys studio',
  'Besançon, France': 'Besançon manufacture', 'Arezzo, Italy': 'Arezzo gold refinery', 'Frankfurt, Germany': 'Frankfurt DC',
};
// Road distance to the Frankfurt DC (km, about).
const KM = { Paris: 570, Milan: 690, Biella: 770, Como: 640, Porto: 2000, Braga: 2000, 'Guimarães': 2000, Felgueiras: 2000, Florence: 980, Naples: 1450, Bergamo: 690, Ubrique: 2350, Caen: 800, Lyon: 720, Dublin: 1350, Donegal: 1500, Galway: 1550, Prato: 990, Lombardy: 690, Montegranaro: 1150, Morez: 540, Besançon: 450 };
const TEXT = [['Mongolian cashmere', 'recycled cashmere'], ['Scottish Borders', 'Donegal'], ['Hawick', 'Donegal'], ['London studio', 'Dublin studio'], ['in London', 'in Dublin'], ['Tokyo', 'Frankfurt'], ['Japanese', 'Italian'], ['Kurashiki', 'Lombardy']];
const STEP = {
  'Tokyo DC': ['Frankfurt DC', 'FRA'], 'Colombo Plant': ['Porto Plant', 'OPO'], 'Dhaka Factory': ['Braga Factory', 'BRG'], 'Osaka DC': ['Rotterdam DC', 'RTM'],
  'Ginza Store': ['Paris Store', 'PAR'], 'Tokyo Quality Lab': ['Frankfurt Quality Lab', 'FRA'], 'Osaka Repair Center': ['Rotterdam Repair Center', 'RTM'], 'Chiba Recycling': ['Antwerp Recycling', 'ANR'],
  'Ginza Boutique': ['Munich Boutique', 'MUC'], 'Omotesando Boutique': ['Amsterdam Boutique', 'AMS'], 'Hawick Mill': ['Donegal Mill', 'DNG'], 'London DC': ['Dublin DC', 'DUB'], 'London Repair Studio': ['Dublin Repair Studio', 'DUB'],
  'Geneva DC': ['Lyon DC', 'LYS'], 'Geneva Service Centre': ['Lyon Service Centre', 'LYS'], 'Le Sentier Manufacture': ['Besançon Manufacture', 'BES'],
};
const CITY_AT = { FRA: [50.11, 8.68, 'Frankfurt, DE'], OPO: [41.15, -8.61, 'Porto, PT'], BRG: [41.55, -8.42, 'Braga, PT'], RTM: [51.92, 4.48, 'Rotterdam, NL'], PAR: [48.86, 2.35, 'Paris, FR'], ANR: [51.22, 4.40, 'Antwerp, BE'], MUC: [48.14, 11.58, 'Munich, DE'], AMS: [52.37, 4.90, 'Amsterdam, NL'], DNG: [54.65, -8.11, 'Donegal, IE'], DUB: [53.35, -6.26, 'Dublin, IE'], LYS: [45.76, 4.84, 'Lyon, FR'], BES: [47.24, 6.02, 'Besançon, FR'] };
const SCAN_TO = {
  Japan: [['Germany', 'Berlin', 'Berlin', 52.52, 13.40], ['Germany', 'Bavaria', 'Munich', 48.14, 11.58], ['Germany', 'Hamburg', 'Hamburg', 53.55, 9.99]],
  'United States': [['France', 'Île-de-France', 'Paris', 48.86, 2.35], ['France', 'Auvergne-Rhône-Alpes', 'Lyon', 45.76, 4.84]],
  'United Arab Emirates': [['Spain', 'Madrid', 'Madrid', 40.42, -3.70], ['Spain', 'Catalonia', 'Barcelona', 41.39, 2.17]],
  'United Kingdom': [['Ireland', 'Leinster', 'Dublin', 53.35, -6.26]], Switzerland: [['Austria', 'Vienna', 'Vienna', 48.21, 16.37]],
  'Hong Kong': [['Netherlands', 'North Holland', 'Amsterdam', 52.37, 4.90]], Singapore: [['Belgium', 'Brussels', 'Brussels', 50.85, 4.35]],
};
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };
const place = (v) => (v && PLACE[v]) || (v && COUNTRY[v]) || v;
const text = (s) => { let o = String(s || ''); for (const [a, b] of TEXT) o = o.split(a).join(b); return o; };

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  const backup = {};
  for (const c of ['products', 'companies', 'brands', 'capturerecords']) backup[c] = await db.collection(c).find({}).toArray();
  backup.scanrecords = await db.collection('scanrecords').find({ 'location.country': { $in: Object.keys(SCAN_TO) } }).project({ location: 1 }).toArray();
  const file = `/home/ubuntu/backup-${dateKeyJst(new Date())}-eu-only.json`;
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log('backup', file);

  // Products.
  let np = 0;
  for (const p of backup.products) {
    const set = {};
    const mats = (p.materialSize && p.materialSize.materials) || [];
    if (mats.some((m) => place(m.origin) !== m.origin)) set['materialSize.materials'] = mats.map((m) => ({ ...m, origin: place(m.origin) }));
    const t = p.traceabilityEsg;
    if (t) {
      const mo = (t.materialOrigins || []).map((m) => { const c = place(m.country); return c !== m.country ? { ...m, country: c, companyName: SUPPLIER[c] || m.companyName } : m; });
      const from = place(t.madeIn || (t.route && t.route.origin) || '');
      const to = 'Frankfurt, Germany';
      const km = KM[String(from).split(',')[0]] || 900;
      const nt = { ...t, materialOrigins: mo, madeIn: from, originCountry: from.split(', ').pop(), shippingLog: `Shipped from ${from} to ${to}`, distance: `${km.toLocaleString('en-US')} km`, co2Transportation: `${(km * 0.0002).toFixed(2)} kg CO₂e`, route: { ...(t.route || {}), origin: from, destination: to, mode: 'Road', emissions: `${(km * 0.0002).toFixed(2)} kg CO₂e` } };
      if (JSON.stringify(nt) !== JSON.stringify(t)) set.traceabilityEsg = nt;
    }
    for (const f of ['aboutProduct', 'detail', 'model']) if (p[f] && text(p[f]) !== p[f]) set[f] = text(p[f]);
    if (p.brandInfo && p.brandInfo.detail && text(p.brandInfo.detail) !== p.brandInfo.detail) set['brandInfo.detail'] = text(p.brandInfo.detail);
    if (Object.keys(set).length) { await db.collection('products').updateOne({ _id: p._id }, { $set: set }); np++; }
  }
  console.log('products', np);

  // Ashcombe & Rhys: Ireland.
  const ash = { detail: 'Cashmere and knitwear knitted in Donegal, dresses cut in Dublin', tagline: 'Knitwear · Dublin' };
  await db.collection('brands').updateMany({ name: 'Ashcombe & Rhys' }, { $set: ash });
  await db.collection('companies').updateMany({ 'brand.name': 'Ashcombe & Rhys' }, { $set: { 'brand.detail': ash.detail, title: 'Irish knitwear house' } });
  await db.collection('products').updateMany({ 'brandInfo.name': 'Ashcombe & Rhys' }, { $set: { 'brandInfo.detail': ash.detail } });

  // Companies: workflow places.
  let nc = 0;
  for (const c of backup.companies) {
    const steps = c.processSteps || [];
    if (!steps.some((s) => STEP[s.entity])) continue;
    await db.collection('companies').updateOne({ _id: c._id }, { $set: { processSteps: steps.map((s) => (STEP[s.entity] ? { ...s, entity: STEP[s.entity][0] } : s)) } });
    nc++;
  }
  console.log('companies', nc);

  // Work records.
  let nr = 0;
  for (const r of backup.capturerecords) {
    const m = STEP[r.stepEntity];
    if (!m) continue;
    const [entity, code] = m;
    const at = CITY_AT[code];
    const set = { stepEntity: entity, refCode: code };
    if (r.refNumber) set.refNumber = String(r.refNumber).replace(/^[A-Z]{2,4}-/, `${code}-`);
    if (at && r.location) set.location = { ...r.location, latitude: at[0], longitude: at[1], address: at[2] };
    await db.collection('capturerecords').updateOne({ _id: r._id }, { $set: set });
    nr++;
  }
  console.log('work records', nr);

  // Shopper scans.
  let ns = 0;
  for (const s of backup.scanrecords) {
    const opts = SCAN_TO[s.location.country];
    const [country, region, city, lat, lon] = opts[ns % opts.length];
    const jitter = () => ((ns * 7919) % 100 - 50) / 1250;
    await db.collection('scanrecords').updateOne({ _id: s._id }, { $set: { 'location.country': country, 'location.region': region, 'location.city': city, 'location.latitude': +(lat + jitter()).toFixed(4), 'location.longitude': +(lon - jitter()).toFixed(4) } });
    ns++;
  }
  console.log('scans', ns);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
