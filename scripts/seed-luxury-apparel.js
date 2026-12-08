/* eslint-disable no-console */
// Luxury apparel demo (client 2026-12-08): three fictional ready-to-wear
// houses — Maison Aurèle (Paris: coats and tailoring), Vellacorte (Milan:
// leather and evening) and Ashcombe & Rhys (London: knitwear and dresses) —
// with full passports, every code type and 60 days of shopper scans.
// Every product has 9–12 photos of the same piece (one photo shoot each,
// Pexels, free licence; sources in seed-luxury-apparel-sources.json).
// The houses are fictional (no website, so no "Buy online" link).
// Run on the server from the backend folder, with the pictures already in
// dist/uploads (lx-*.jpg, brand-{aurele,vellacorte,ashcombe}-{logo.png,cover.jpg}):
//   node scripts/seed-luxury-apparel.js
// Re-running skips what already exists (companies by email, products by SKU).
// A backup of every touched collection is written first.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const D = (p) => require(path.join(__dirname, '..', 'dist', p));
const Product = D('models/productModel');
const Company = D('models/companyModel');
const Brand = D('models/brandModel');
const QRcode = D('models/qrcodeModel');
const ProductIdentifier = D('models/productIdentifierModel');
const ScanRecord = D('models/scanRecordModel');
const PMC = D('models/pmcModel');
const ProductHolding = D('models/productHoldingModel');
const { resolvePmc } = D('services/pmcService');
const { buildPublicProductUrl, buildDigitalLinkUrl: buildGs1DigitalLink } = D('utils/publicUrl');

const SHOPPER = '6ad4f28e6f830fd6de197084';
const OTHER_USERS = ['6ae1d1e50f3c4bb3b24a7765', '6aeae05900aac9be0ebc114d', '6ae9bd6200aac9be0ebc0bed'];
const UPLOADS = path.join(__dirname, '..', 'dist', 'uploads');
const QR_PER_PRODUCT = 40;
const RFID_PER_PRODUCT = 12;

let seed = 20261208;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

const IMAGES = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-luxury-apparel-images.json'), 'utf8'));

// ---------- Houses ----------
const COMPANIES = {
  aurele: {
    email: 'atelier@aurele-demo.example', name: 'Maison Aurèle SAS', title: 'Paris couture house', companyType: 'apparelTextiles',
    brand: { name: 'Maison Aurèle', detail: 'Coats and tailoring cut and finished by hand in Paris since 1961', tagline: 'Couture · Paris', websiteUrl: '', logoUrl: 'brand-aurele-logo.png', coverUrl: 'brand-aurele-cover.jpg' },
    steps: [['Paris Atelier', 'finalInspection'], ['Paris Atelier', 'packing'], ['Paris DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Ginza Boutique', 'storeReceipt'], ['Paris Repair Atelier', 'returnCheck']],
    service: { email: 'service@aurele-demo.example', phone: '+33 1 00 00 19 61', web: '' },
  },
  vellacorte: {
    email: 'atelier@vellacorte-demo.example', name: 'Vellacorte S.p.A.', title: 'Milanese leather and evening house', companyType: 'apparelTextiles',
    brand: { name: 'Vellacorte', detail: 'Leather and eveningwear made in its own Milanese workshops', tagline: 'Pelletteria · Milano', websiteUrl: '', logoUrl: 'brand-vellacorte-logo.png', coverUrl: 'brand-vellacorte-cover.jpg' },
    steps: [['Milan Atelier', 'finalInspection'], ['Milan Atelier', 'packing'], ['Milan DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Omotesando Boutique', 'storeReceipt'], ['Milan Repair Atelier', 'returnCheck']],
    service: { email: 'service@vellacorte-demo.example', phone: '+39 02 0000 1974', web: '' },
  },
  ashcombe: {
    email: 'studio@ashcombe-demo.example', name: 'Ashcombe & Rhys Ltd', title: 'London knitwear house', companyType: 'apparelTextiles',
    brand: { name: 'Ashcombe & Rhys', detail: 'Cashmere and knitwear knitted in the Scottish Borders, dresses cut in London', tagline: 'Knitwear · London', websiteUrl: '', logoUrl: 'brand-ashcombe-logo.png', coverUrl: 'brand-ashcombe-cover.jpg' },
    steps: [['Hawick Mill', 'finalInspection'], ['Hawick Mill', 'packing'], ['London DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Ginza Boutique', 'storeReceipt'], ['London Repair Studio', 'returnCheck']],
    service: { email: 'service@ashcombe-demo.example', phone: '+44 20 0000 1988', web: '' },
  },
};

const svc = (co, o) => ({
  enabled: o.enabled !== false, summary: o.summary, steps: o.steps || [], partnerName: o.partner || '', url: o.enabled === false ? '' : co.service.web,
  email: co.service.email, phone: co.service.phone, cost: o.cost || '', time: o.time || '', note: o.note || '', acceptRequests: o.enabled !== false,
});
// Repair, resale, rental and take-back for every piece (rental also for
// day pieces: the client wants all four services on every product).
const CIRCULARITY = (co, house) => ({
  repair: svc(co, { summary: 'Invisible mending, relining, new buttons and alterations by the tailors who made it, so the piece lasts for decades.', steps: ['Send a repair request here and tell us what needs doing.', 'We reply within 2 working days with a quote and a prepaid garment box.', 'Our tailors repair or alter the piece by hand.', 'It comes back pressed, in its garment bag.'], partner: `${house} Atelier`, cost: 'Alterations from €80; relining from €260', time: '2–4 weeks', note: 'Every repair is recorded in the passport.' }),
  resell: svc(co, { summary: 'Resell it as Certified Pre-Owned: the passport proves it is genuine and shows its history to the next owner.', steps: ['Send a resale request and describe the condition.', 'We inspect, clean and press the piece and suggest a fair price.', 'It is listed with its passport; ownership moves to the buyer when it sells.', 'You are paid once the buyer confirms receipt.'], partner: `${house} Pre-Owned`, cost: 'Up to 65% of the sale price', time: 'Paid within 5 days of the sale' }),
  rent: svc(co, { summary: 'Rent it for an event or a season; it is cleaned and checked between every wear.', steps: ['Send a rental request with your dates and size.', 'We confirm availability within 1 working day.', 'It arrives cleaned and pressed two days before your date.', 'Send it back in the same box; we take care of cleaning.'], partner: `${house} Rental`, cost: 'From 8% of the price per week', time: '4 days to 4 weeks' }),
  recycle: svc(co, { summary: 'At the end of its life we take it back: fibres are sorted and re-spun, linings and trims recycled separately.', steps: ['Send a take-back request.', 'Bring it to any boutique or post it with our prepaid label.', 'Fibres, linings and trims are separated and recycled.', 'You receive a voucher for your next piece.'], partner: `${house} take-back`, cost: '€100 voucher', time: 'Any boutique or by post' }),
});
const CARE = {
  wool: { iconIds: [], description: 'Dry clean only. Brush after wearing and hang on a shaped hanger.', tips: ['Dry clean only, at most twice a season', 'Brush with a soft clothes brush after wearing', 'Hang on a broad shaped hanger', 'Air it for a day before putting it away', 'Store in a breathable garment bag with cedar'] },
  tailoring: { iconIds: [], description: 'Dry clean sparingly; steam to refresh. Rest a day between wears.', tips: ['Dry clean only when needed', 'Steam rather than press to refresh', 'Hang the jacket on a shaped hanger', 'Rest it for a day between wears', 'Empty the pockets to keep the shape'] },
  leather: { iconIds: [], description: 'Wipe with a soft dry cloth; condition the leather twice a year.', tips: ['Wipe with a soft dry cloth', 'Condition the leather twice a year', 'Let it dry slowly away from heat if it gets wet', 'Hang on a broad hanger, never fold', 'Have stains cleaned by a leather specialist'] },
  evening: { iconIds: [], description: 'Specialist clean only. Store flat or hung in its garment bag.', tips: ['Specialist dry clean only', 'Keep away from perfume and deodorant', 'Store in its breathable garment bag', 'Do not iron the metallic panels', 'Have repairs done by our atelier'] },
  cashmere: { iconIds: [], description: 'Hand wash cold or dry clean. Dry flat; never hang.', tips: ['Hand wash cold with wool detergent', 'Roll in a towel, then dry flat', 'Fold — never hang', 'De-pill gently with a cashmere comb', 'Store with cedar in a breathable bag'] },
  dress: { iconIds: [], description: 'Dry clean only. Steam on a low setting.', tips: ['Dry clean only', 'Steam on a low setting', 'Hang on a padded hanger', 'Keep the white collar away from make-up', 'Store in its garment bag'] },
};

// ---------- Categories ----------
const CATS = [['tailoring', 'Tailoring', 'TLR'], ['leather', 'Leather', 'LTH'], ['dresses', 'Dresses & gowns', 'DRS']];

// ---------- Products ----------
const INT = (stock) => ['XS', 'S', 'M', 'L', 'XL'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 5 - (stock[i] || 0)) }));
const IT_M = (stock) => ['46', '48', '50', '52', '54'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 5 - (stock[i] || 0)) }));
const RWS = { title: 'Responsible Wool Standard (RWS)', issuer: 'Textile Exchange', content: 'The wool comes from farms that care for the sheep and the land they graze.', validUntil: '2027-06-30' };
const GCS = { title: 'Good Cashmere Standard', issuer: 'Aid by Trade Foundation', content: 'Cashmere from goats raised to strict animal-welfare and land-care rules.', validUntil: '2027-03-31' };
const LWG = { title: 'Leather Working Group — Gold', issuer: 'Leather Working Group', content: 'The tannery meets the highest LWG rating for water, energy and chemical management.', validUntil: '2027-09-30' };
const OEKO = { title: 'OEKO-TEX Standard 100', issuer: 'OEKO-TEX', content: 'Every thread, lining and trim tested for harmful substances.', validUntil: '2027-01-31' };
const ROUTE_PARIS = ['Paris, France', 'Tokyo, Japan', 'Air', '9,700 km', '18 kg CO₂e', '3.1 kg CO₂e'];
const ROUTE_MILAN = ['Milan, Italy', 'Tokyo, Japan', 'Air', '9,800 km', '22 kg CO₂e', '3.2 kg CO₂e'];
const ROUTE_HAWICK = ['Hawick, United Kingdom', 'Tokyo, Japan', 'Air', '9,600 km', '11 kg CO₂e', '1.4 kg CO₂e'];
const ROUTE_LONDON = ['London, United Kingdom', 'Tokyo, Japan', 'Air', '9,600 km', '9 kg CO₂e', '1.2 kg CO₂e'];

const P = [
  // Maison Aurèle — coats and tailoring
  { co: 'aurele', slug: 'camel-wrap-coat', name: 'Camel Double-Face Wrap Coat', model: 'Double-face wool and cashmere · belted', sku: 'AUR-CT-CM01', cat: 'outerwear', type: "Women's wrap coat", color: 'Camel', colorHex: '#c19a75', sizes: INT([1, 3, 4, 3, 1]), sizeSystem: 'INT', price: 3400, date: '2026-09-12', warranty: 2, care: 'wool',
    detail: 'Double-face wool and cashmere, no lining\nDropped shoulders, wide lapels\nTie belt and deep patch pockets\nSeams finished by hand',
    about: 'A relaxed wrap coat in double-face camel wool and cashmere, made without a lining: the two faces of the cloth are split and sewn together by hand, so it is soft, light and warm. It takes one tailor about 30 hours. Its Digital Product Passport records the mill, every repair and every owner.',
    facts: { material: '80% virgin wool, 20% cashmere', fit: 'Relaxed — take your usual size', wash: 'Dry clean only', durability: 'Made to last a lifetime with care' },
    materials: [['Virgin wool, double face', 80, 'Biella, Italy', 'Lanificio Biellese (mill)'], ['Cashmere', 20, 'Inner Mongolia, China', 'Alashan herders cooperative']], route: ROUTE_PARIS, certs: [RWS, GCS] },
  { co: 'aurele', slug: 'black-overcoat', name: 'Black Wool Overcoat', model: 'Single-breasted · melton wool', sku: 'AUR-CT-BK02', cat: 'outerwear', type: "Women's overcoat", color: 'Black', colorHex: '#1d1d1f', sizes: INT([1, 2, 4, 3, 1]), sizeSystem: 'INT', price: 2900, date: '2026-09-25', warranty: 2, care: 'wool',
    detail: 'Dense melton wool, silk-blend lining\nSingle-breasted with horn buttons\nSlightly oversized shoulders\nHand-felled collar',
    about: 'A clean single-breasted overcoat in dense black melton wool that keeps out wind and rain, lined in a silk blend. The collar is felled by hand so it rolls naturally and holds its shape for years.',
    facts: { material: '100% virgin wool; 70% silk, 30% cupro lining', fit: 'Slightly oversized', wash: 'Dry clean only', durability: 'Made to last a lifetime with care' },
    materials: [['Virgin wool melton', 86, 'Biella, Italy', 'Lanificio Biellese (mill)'], ['Silk and cupro lining', 12, 'Como, Italy', 'Seteria Lariana'], ['Horn buttons', 2, 'Lombardy, Italy', 'Bottonificio Lombardo']], route: ROUTE_PARIS, certs: [RWS] },
  { co: 'aurele', slug: 'trouser-suit', name: 'Black Wool Trouser Suit', model: 'Single-breasted jacket · wide trousers', sku: 'AUR-TS-BK03', cat: 'tailoring', type: "Women's trouser suit", color: 'Black', colorHex: '#202022', sizes: INT([1, 3, 4, 2, 1]), sizeSystem: 'INT', price: 2650, date: '2026-10-05', warranty: 2, care: 'tailoring',
    detail: 'Fine wool gabardine\nSingle-breasted jacket, half-canvassed\nHigh-rise wide trousers with pressed crease\nSilk-blend lining',
    about: 'A two-piece suit in fine black wool gabardine: a half-canvassed single-breasted jacket that moulds to you over time, and high-rise wide trousers with a pressed crease. Wear it together or apart.',
    facts: { material: '100% virgin wool gabardine', fit: 'Jacket true to size; trousers wide', wash: 'Dry clean only', durability: 'Canvassed — can be altered for years' },
    materials: [['Wool gabardine', 82, 'Biella, Italy', 'Lanificio Biellese (mill)'], ['Silk and cupro lining', 10, 'Como, Italy', 'Seteria Lariana'], ['Horsehair canvas', 6, 'Lyon, France', 'Toiles de Lyon'], ['Corozo buttons', 2, 'Lombardy, Italy', 'Bottonificio Lombardo']], route: ROUTE_PARIS, certs: [RWS] },
  // Vellacorte — leather and evening
  { co: 'vellacorte', slug: 'leather-biker', name: 'Black Lambskin Biker Jacket', model: 'Nappa lambskin · funnel neck', sku: 'VLC-LJ-BK01', cat: 'leather', type: "Women's leather jacket", color: 'Black', colorHex: '#121212', sizes: INT([1, 3, 3, 2, 1]), sizeSystem: 'INT', price: 4200, date: '2026-09-08', warranty: 2, care: 'leather',
    detail: 'Supple nappa lambskin\nFunnel neck and quilted shoulders\nSilk-blend lining\nHand-finished edges',
    about: 'A biker jacket cut from supple nappa lambskin with a high funnel neck and quilted shoulders. The leather is chrome-free tanned and softens with every wear; every edge is turned and finished by hand in Milan.',
    facts: { material: '100% lambskin; silk-blend lining', fit: 'Close fit — take your usual size', wash: 'Leather specialist only', durability: 'Re-conditioned in our atelier' },
    materials: [['Nappa lambskin, chrome-free tanned', 84, 'Arzignano, Italy', 'Conceria Chiampo'], ['Silk and cupro lining', 12, 'Como, Italy', 'Seteria Lariana'], ['Gunmetal zips and trims', 4, 'Lombardy, Italy', 'Minuterie Lombarde']], route: ROUTE_MILAN, certs: [LWG] },
  { co: 'vellacorte', slug: 'silver-gown', name: 'Silver Lamé Corset Gown', model: 'Sculpted corset · fringed silk skirt', sku: 'VLC-EV-SV02', cat: 'dresses', type: 'Evening gown', color: 'Silver', colorHex: '#c9ccd1', sizes: INT([1, 2, 2, 1, 0]), sizeSystem: 'INT', price: 6800, date: '2026-10-18', warranty: 2, care: 'evening',
    detail: 'Silver lamé corset with internal boning\nFloor-length skirt of fringed silk\nHidden side zip\nMade to order in six weeks',
    about: 'An evening gown with a sculpted silver lamé corset, boned inside so it holds its line, over a fringed silk skirt that moves with every step. Each gown is made to order in our Milan atelier.',
    facts: { material: 'Lamé (silk and metallised yarn); silk fringe', fit: 'Made to your measurements', wash: 'Specialist clean only', durability: 'Re-fitted and repaired by our atelier' },
    materials: [['Silk lamé', 46, 'Como, Italy', 'Seteria Lariana'], ['Silk fringe', 38, 'Como, Italy', 'Seteria Lariana'], ['Corset boning and lining', 14, 'Milan, Italy', 'Vellacorte atelier'], ['Zip and hooks', 2, 'Lombardy, Italy', 'Minuterie Lombarde']], route: ROUTE_MILAN, certs: [OEKO] },
  { co: 'vellacorte', slug: 'dinner-jacket', name: 'Black Satin-Lapel Dinner Jacket', model: 'Shawl lapel · grain de poudre wool', sku: 'VLC-TX-BK03', cat: 'tailoring', type: "Men's dinner jacket", color: 'Black', colorHex: '#18181a', sizes: IT_M([1, 3, 4, 2, 1]), sizeSystem: 'IT', price: 3100, date: '2026-10-01', warranty: 2, care: 'tailoring',
    detail: 'Grain de poudre wool\nSilk satin shawl lapel\nFully canvassed, hand-set sleeves\nOne-button front',
    about: 'A one-button dinner jacket in black grain de poudre wool with a silk satin shawl lapel. Fully canvassed with hand-set sleeves, it is made to be worn to evening events for decades and altered as you change.',
    facts: { material: '100% wool; silk satin lapel', fit: 'Slim — take your usual size', wash: 'Dry clean only', durability: 'Fully canvassed — can be altered for years' },
    materials: [['Grain de poudre wool', 78, 'Biella, Italy', 'Lanificio Biellese (mill)'], ['Silk satin', 8, 'Como, Italy', 'Seteria Lariana'], ['Horsehair canvas', 10, 'Lyon, France', 'Toiles de Lyon'], ['Silk-covered buttons', 4, 'Lombardy, Italy', 'Bottonificio Lombardo']], route: ROUTE_MILAN, certs: [RWS] },
  // Ashcombe & Rhys — knitwear and dresses
  { co: 'ashcombe', slug: 'cashmere-turtleneck', name: 'Mist Cashmere Rib Turtleneck', model: 'Chunky rib · 6-ply cashmere', sku: 'ASR-KN-MS01', cat: 'knitwear', type: 'Turtleneck sweater', color: 'Mist blue', colorHex: '#b9c6cc', sizes: INT([2, 4, 5, 4, 2]), sizeSystem: 'INT', price: 1250, date: '2026-10-10', warranty: 2, care: 'cashmere',
    detail: '6-ply Mongolian cashmere\nChunky rib with a deep turtleneck\nDropped shoulders, relaxed body\nFully fashioned, linked by hand',
    about: 'A relaxed turtleneck knitted from heavy 6-ply cashmere in a soft mist blue. It is fully fashioned — every panel knitted to shape — and linked by hand in Hawick, so it keeps its shape and gets softer with every wash.',
    facts: { material: '100% cashmere', fit: 'Relaxed — size down for a closer fit', wash: 'Hand wash cold, dry flat', durability: 'Re-knitting and darning in our studio' },
    materials: [['Cashmere, 6-ply', 100, 'Inner Mongolia, China', 'Alashan herders cooperative']], route: ROUTE_HAWICK, certs: [GCS, OEKO] },
  { co: 'ashcombe', slug: 'green-collar-dress', name: 'Bottle Green Collared Dress', model: 'Pinstripe wool · white collar and cuffs', sku: 'ASR-DR-GR02', cat: 'dresses', type: 'Day dress', color: 'Bottle green', colorHex: '#1f4a37', sizes: INT([1, 3, 3, 2, 1]), sizeSystem: 'INT', price: 1890, date: '2026-10-22', warranty: 2, care: 'dress',
    detail: 'Bottle green wool with a fine pinstripe\nDetachable white cotton collar and puff sleeves\nFitted bodice, straight skirt\nConcealed back zip',
    about: 'A fitted day dress in bottle green pinstripe wool with a crisp white collar and puff sleeves. Cut and sewn in our London studio; the collar detaches for cleaning.',
    facts: { material: 'Wool pinstripe; cotton poplin collar and sleeves', fit: 'Fitted — take your usual size', wash: 'Dry clean only', durability: 'Alterations and repairs in our studio' },
    materials: [['Wool pinstripe', 72, 'Huddersfield, United Kingdom', 'Pennine worsted mill'], ['Cotton poplin', 24, 'Lancashire, United Kingdom', 'Lancashire weavers'], ['Zip and buttons', 4, 'London, United Kingdom', 'Ashcombe & Rhys studio']], route: ROUTE_LONDON, certs: [OEKO] },
];

const CITIES = [['Japan', 'Tokyo', 'Tokyo', 35.68, 139.76, 30], ['Japan', 'Osaka', 'Osaka', 34.69, 135.5, 10], ['United States', 'New York', 'New York', 40.71, -74.0, 12], ['United States', 'California', 'Los Angeles', 34.05, -118.24, 6], ['Germany', 'Berlin', 'Berlin', 52.52, 13.4, 6], ['France', 'Île-de-France', 'Paris', 48.86, 2.35, 9], ['United Kingdom', 'England', 'London', 51.51, -0.13, 7], ['Switzerland', 'Geneva', 'Geneva', 46.2, 6.14, 6], ['Singapore', 'Singapore', 'Singapore', 1.35, 103.82, 5], ['Hong Kong', 'Hong Kong', 'Hong Kong', 22.32, 114.17, 5], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 6], ['United Arab Emirates', 'Dubai', 'Dubai', 25.2, 55.27, 4]];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;

  // 1. Backup.
  const backup = {};
  for (const c of ['companies', 'brands', 'products', 'qrcodes', 'productidentifiers', 'pmcs', 'pmcidentifiers', 'scanrecords', 'productholdings', 'platformsettings']) backup[c] = await db.collection(c).find({}).toArray();
  const backupFile = `/home/ubuntu/backup-${dateKeyJst(new Date())}-seed-luxury-apparel.json`;
  fs.writeFileSync(backupFile, JSON.stringify(backup));
  console.log('backup', backupFile);

  // 2. Pictures must be in dist/uploads already.
  const missing = [...Object.values(IMAGES).flat(), ...Object.values(COMPANIES).flatMap((c) => [c.brand.logoUrl, c.brand.coverUrl])].filter((f) => !fs.existsSync(path.join(UPLOADS, f)));
  if (missing.length) { console.error('missing pictures in dist/uploads:', missing.join(', ')); process.exit(1); }

  // 3. Categories.
  const settings = await db.collection('platformsettings').findOne({ key: 'itemCategories' });
  if (settings) {
    const have = new Set((settings.itemCategories || []).map((c) => c.key));
    const add = CATS.filter(([k]) => !have.has(k)).map(([key, label, skuPrefix]) => ({ key, label, skuPrefix }));
    if (add.length) await db.collection('platformsettings').updateOne({ _id: settings._id }, { $push: { itemCategories: { $each: add } } });
    console.log('categories added', add.length);
  }

  // 4. Houses and their brands.
  const companyIds = {};
  for (const [key, c] of Object.entries(COMPANIES)) {
    let co = await Company.findOne({ email: c.email });
    if (!co) {
      co = await Company.create({ name: c.name, email: c.email, role: 'company', title: c.title, companyType: c.companyType, isVerified: true, emailVerified: true, profileCompleted: true, allowedEmailDomains: [], processSteps: c.steps.map(([entity, type]) => ({ entity, type })), brand: { name: c.brand.name, detail: c.brand.detail, websiteUrl: c.brand.websiteUrl, logoUrl: c.brand.logoUrl, coverUrl: c.brand.coverUrl } });
      console.log('company', c.name, String(co._id));
    }
    companyIds[key] = co._id;
    await Brand.updateOne({ company_id: co._id, nameKey: c.brand.name.toLowerCase() }, { $set: { name: c.brand.name, detail: c.brand.detail, tagline: c.brand.tagline, websiteUrl: c.brand.websiteUrl, logoUrl: c.brand.logoUrl, coverUrl: c.brand.coverUrl, hidden: false } }, { upsert: true });
  }

  // 5. Products.
  const products = [];
  for (const [i, d] of P.entries()) {
    const co = COMPANIES[d.co];
    const companyId = companyIds[d.co];
    const gtin = ean13(`4560472${String(100 + i).padStart(5, '0')}`);
    let prod = await Product.findOne({ skuStyleNumber: d.sku, is_deleted: { $ne: true } });
    if (!prod) {
      const [from, to, mode, distance, co2p, co2t] = d.route;
      const brandInfo = { name: co.brand.name, detail: co.brand.detail, websiteUrl: co.brand.websiteUrl, logoUrl: co.brand.logoUrl, coverUrl: co.brand.coverUrl };
      prod = await Product.create({
        company_id: companyId, current_owner: { kind: 'Company', id: companyId },
        name: d.name, model: d.model, detail: d.detail, aboutProduct: d.about, productType: d.type, color: d.color, colorHex: d.colorHex, size: d.sizes.map((s) => s.label).join(' / '), sizes: d.sizes, sizeSystem: d.sizeSystem,
        manufactureDate: d.date, warrantyStatus: 'Active', warrantyValidYears: d.warranty, detailFacts: { ...d.facts, traceableIdentity: 'Traceable' },
        itemCategory: d.cat, skuStyleNumber: d.sku, gtin: `0${gtin}`, gs1DigitalLink: i % 3 === 1, brandInfo,
        price: d.price, currency: 'EUR', purchaseUrl: '',
        certifications: d.certs, images: IMAGES[d.slug], files: [], videos: [],
        warrantyAndGuarantee: { images: [], files: [], videos: [], warranty: { period: d.warranty, unit: 0, notime: false, lifetime: false }, guarantee: { period: 0, unit: 0, notime: false, lifetime: false } },
        materialSize: { size: d.sizes.map((s) => s.label).join(' / '), materials: d.materials.map(([m, pct, origin]) => ({ material: m, percent: pct, origin, icon: '', required: false, certificate: '' })) },
        maintenance: CARE[d.care],
        disposal: { repairUrl: co.service.web, reuseUrl: co.service.web, rentalUrl: co.service.web, disposeUrl: co.service.web },
        circularity: CIRCULARITY(co, co.brand.name),
        traceabilityEsg: { madeIn: from, originCountry: from.split(', ').pop(), materialOrigins: d.materials.map(([m, , country, companyName]) => ({ material: m, country, companyName, icon: '' })), shippingLog: `Shipped from ${from} to ${to}`, distance, co2Production: co2p, co2Transportation: co2t, route: { origin: from, destination: to, mode, emissions: co2t } },
        sustainabilityImpact: { co2Avoided: '', waterSaved: '', energySaved: '', items: [] },
        tabVideos: { materials: [], care: [], dispose: [], traceability: [], warranty: [] },
        total_minted_amount: 0, printed_amount: 0,
      });
      console.log('product', d.name, String(prod._id));
    } else {
      console.log('exists', d.name);
    }
    products.push({ doc: prod, d, gtin, companyId, index: i });
  }

  // 6. Codes: QR, barcode, GS1 Digital Link, RFID; the house holds the stock.
  for (const p of products) {
    const { doc, gtin, companyId, index } = p;
    if (doc.total_minted_amount >= QR_PER_PRODUCT) continue;
    const haveQr = await QRcode.countDocuments({ product_id: doc._id });
    for (let q = haveQr + 1; q <= QR_PER_PRODUCT; q++) {
      await QRcode.create({ product_id: doc._id, company_id: companyId, qrcode_id: q });
      await resolvePmc({ product_id: doc._id, company_id: companyId, qrcode_id: q, source_type: 'qr', raw_value: buildPublicProductUrl(doc._id, q) });
    }
    await ProductIdentifier.create({ product_id: doc._id, company_id: companyId, source_type: 'barcode', raw_value: gtin, gtin, note: 'Care label (EAN-13)' });
    for (let q = 1; q <= 5; q++) {
      const link = buildGs1DigitalLink(`0${gtin}`, q);
      await ProductIdentifier.create({ product_id: doc._id, company_id: companyId, source_type: 'gs1dl', raw_value: link, gtin: `0${gtin}`, note: `Item #${q}` });
      await resolvePmc({ product_id: doc._id, company_id: companyId, qrcode_id: q, source_type: 'gs1dl', raw_value: link });
    }
    for (let q = 1; q <= RFID_PER_PRODUCT; q++) {
      const epc = `30340F${(0x4C00 + index).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
      await ProductIdentifier.create({ product_id: doc._id, company_id: companyId, source_type: 'rfid', raw_value: epc, gtin: '', note: `Item #${q}` });
      await resolvePmc({ product_id: doc._id, company_id: companyId, qrcode_id: q, source_type: 'rfid', raw_value: epc });
    }
    await Product.updateOne({ _id: doc._id }, { $set: { total_minted_amount: QR_PER_PRODUCT, printed_amount: 16, 'identifier_printed_amounts.rfid': RFID_PER_PRODUCT, 'identifier_printed_amounts.gs1dl': 5, 'identifier_printed_amounts.barcode': 1 } });
    await ProductHolding.create({ product_id: doc._id, owner: { kind: 'Company', id: companyId, email: '', name: COMPANIES[p.d.co].brand.name }, quantity: QR_PER_PRODUCT });
    console.log('codes', p.d.name);
  }

  // 7. Shopper scans over the last 60 days (+ today).
  const already = await ScanRecord.countDocuments({ product_id: { $in: products.map((p) => p.doc._id) } });
  if (!already) {
    const now = Date.now();
    const pmcCode = {};
    for (const p of products) for (const pm of await PMC.find({ product_id: p.doc._id, qrcode_id: { $ne: null } }).select('qrcode_id pmc_code').lean()) pmcCode[`${p.doc._id}:${pm.qrcode_id}`] = pm.pmc_code;
    const docs = [];
    const scan = (p, q, when, city) => {
      const [country, region, cityName, lat, lon] = city;
      const kind = weighted([['qr', 76], ['gs1dl', 12], ['barcode', 12]]);
      const raw = kind === 'qr' ? buildPublicProductUrl(p.doc._id, q) : kind === 'gs1dl' ? buildGs1DigitalLink(`0${p.gtin}`, q) : p.gtin;
      const user = weighted([[SHOPPER, 14], [pick(OTHER_USERS), 18], [null, 68]]);
      docs.push({ product_id: p.doc._id, qrcode_id: kind === 'barcode' ? null : q, encrypt_data: raw, user_id: user, scanned_at: new Date(when), createdAt: new Date(when), updatedAt: new Date(when), source: rnd() < 0.85 ? 'scan' : 'visit', ip: '', location: { country, region, city: cityName, latitude: +(lat + (rnd() - 0.5) * 0.08).toFixed(4), longitude: +(lon + (rnd() - 0.5) * 0.08).toFixed(4), source: rnd() < 0.6 ? 'gps' : 'ip' }, security_verified: null, security_qrcode_id: null, pmc_code: kind === 'barcode' ? '' : (pmcCode[`${p.doc._id}:${q}`] || ''), identifier_type: kind });
    };
    for (let i = 0; i < 360; i++) {
      const p = weighted(products.map((x, k) => [x, 3 + ((k * 7) % 9)]));
      const daysAgo = Math.floor(Math.pow(rnd(), 1.7) * 60);
      scan(p, 1 + Math.floor(rnd() * QR_PER_PRODUCT), now - daysAgo * 86400000 - Math.floor(rnd() * 86400000 * 0.9), weighted(CITIES.map((c) => [c, c[5]])));
    }
    for (let i = 0; i < 14; i++) scan(pick(products), 1 + Math.floor(rnd() * QR_PER_PRODUCT), now - Math.floor(rnd() * 8 * 3600000), weighted(CITIES.map((c) => [c, c[5]])));
    await ScanRecord.insertMany(docs);
    console.log('scans', docs.length);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
