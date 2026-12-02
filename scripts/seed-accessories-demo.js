/* eslint-disable no-console */
// Demo data (client 2026-11-30): three premium companies, each with its own
// brand and categories — shoes (Varenne, Milan), eyewear (Maison Lunel,
// Paris) and watches (Valdier, Geneva) — with full passports, every code
// type and 60 days of shopper scans. The brands are fictional (no website,
// so the app shows no "Buy online" link for them).
// Run on the server from the backend folder, with the pictures already in
// dist/uploads (ac-*.jpg, brand-*-logo.png, brand-*-cover.jpg):
//   node scripts/seed-accessories-demo.js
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

let seed = 20261130;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; } return pairs[0][0]; };
const ean13 = (twelve) => { const sum = twelve.split('').reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0); return twelve + ((10 - (sum % 10)) % 10); };
const dateKeyJst = (d) => { const j = new Date(d.getTime() + 9 * 3600000); return `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, '0')}${String(j.getUTCDate()).padStart(2, '0')}`; };

const IMAGES = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-accessories-images.json'), 'utf8'));

// ---------- Companies and brands ----------
const COMPANIES = {
  shoes: {
    email: 'atelier@varenne-demo.example', name: 'Varenne Calzoleria S.r.l.', title: 'Luxury shoemaker', companyType: 'footwearLeather',
    brand: { name: 'Varenne', detail: 'Goodyear-welted shoes made by hand in the Marche since 1952', tagline: 'Calzoleria · Milano', websiteUrl: '', logoUrl: 'brand-varenne-logo.png', coverUrl: 'brand-varenne-cover.jpg' },
    steps: [['Montegranaro Workshop', 'finalInspection'], ['Montegranaro Workshop', 'packing'], ['Milan DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Ginza Boutique', 'storeReceipt'], ['Milan Repair Atelier', 'returnCheck']],
    service: { email: 'service@varenne-demo.example', phone: '+39 02 0000 1952', web: '' },
  },
  glasses: {
    email: 'atelier@lunel-demo.example', name: 'Maison Lunel SAS', title: 'Luxury eyewear maker', companyType: 'eyewear',
    brand: { name: 'Maison Lunel', detail: 'Hand-finished acetate and titanium frames from the Jura', tagline: 'Lunetier · Paris', websiteUrl: '', logoUrl: 'brand-lunel-logo.png', coverUrl: 'brand-lunel-cover.jpg' },
    steps: [['Morez Workshop', 'finalInspection'], ['Morez Workshop', 'packing'], ['Paris DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Omotesando Boutique', 'storeReceipt'], ['Paris Repair Atelier', 'returnCheck']],
    service: { email: 'service@lunel-demo.example', phone: '+33 1 00 00 18 76', web: '' },
  },
  watches: {
    email: 'manufacture@valdier-demo.example', name: 'Valdier Manufacture SA', title: 'Swiss watch manufacture', companyType: 'watchesJewellery',
    brand: { name: 'Valdier', detail: 'Mechanical watches assembled and regulated in the Vallée de Joux', tagline: 'Horlogerie · Genève', websiteUrl: '', logoUrl: 'brand-valdier-logo.png', coverUrl: 'brand-valdier-cover.jpg' },
    steps: [['Le Sentier Manufacture', 'finalInspection'], ['Le Sentier Manufacture', 'packing'], ['Geneva DC', 'shipping'], ['Tokyo DC', 'receiving'], ['Ginza Boutique', 'storeReceipt'], ['Geneva Service Centre', 'returnCheck']],
    service: { email: 'service@valdier-demo.example', phone: '+41 22 000 18 90', web: '' },
  },
};

const svc = (co, o) => ({
  enabled: o.enabled !== false, summary: o.summary, steps: o.steps || [], partnerName: o.partner || '', url: o.enabled === false ? '' : co.service.web,
  email: co.service.email, phone: co.service.phone, cost: o.cost || '', time: o.time || '', note: o.note || '', acceptRequests: o.enabled !== false,
});
const CIRCULARITY = {
  shoes: (co) => ({
    repair: svc(co, { summary: 'Resoling, new heels, stitching and colour restoration in our own atelier, so a pair lasts for decades.', steps: ['Send a repair request here and tell us what needs doing.', 'We reply within 2 working days with a quote and a prepaid shipping box.', 'Our shoemakers resole and restore the pair on its original last.', 'It comes back to you cleaned, polished and with fresh laces.'], partner: 'Varenne Atelier', cost: 'Full resole from €180; heels from €60', time: '3–4 weeks', note: 'Goodyear-welted shoes can be resoled many times.' }),
    resell: svc(co, { summary: 'Resell your pair as Certified Pre-Owned: the passport proves it is genuine and shows every repair.', steps: ['Send a resale request and describe the condition.', 'We inspect the pair and suggest a fair price.', 'It is restored, listed with its passport and sold.', 'You are paid once the buyer confirms receipt.'], partner: 'Varenne Pre-Owned', cost: 'Up to 60% of the sale price', time: 'Paid within 5 days of the sale', note: 'Shoe trees and the box raise the price.' }),
    rent: svc(co, { enabled: false, summary: 'Not offered for shoes.' }),
    recycle: svc(co, { summary: 'At the end of their life we take them back: leather is ground into new material and soles are recycled.', steps: ['Send a recycling request.', 'Bring the pair to any boutique or post it with our prepaid label.', 'Leather, cork and rubber are separated and recycled.', 'You receive a voucher for your next pair.'], partner: 'Varenne take-back', cost: '€50 voucher', time: 'Any boutique or by post' }),
  }),
  glasses: (co) => ({
    repair: svc(co, { summary: 'New lenses, hinges, nose pads and frame adjustments by our opticians, free in the first two years.', steps: ['Send a repair request here and describe what needs doing.', 'We reply within 2 working days with a quote and a prepaid padded envelope.', 'Our opticians repair and re-align the frame.', 'It comes back cleaned, adjusted and in a new case.'], partner: 'Maison Lunel Atelier', cost: 'Adjustments free; new lenses from €90', time: '1–2 weeks', note: 'Keep the passport: it records your lens prescription history.' }),
    resell: svc(co, { summary: 'Resell your frame with its passport so the buyer knows it is a genuine Maison Lunel.', steps: ['Send a resale request and describe the condition.', 'We check and polish the frame and fit new demo lenses.', 'It is listed with its passport.', 'You are paid once the buyer confirms receipt.'], partner: 'Maison Lunel Pre-Owned', cost: 'Up to 55% of the sale price', time: 'Paid within 5 days of the sale' }),
    rent: svc(co, { enabled: false, summary: 'Not offered for eyewear.' }),
    recycle: svc(co, { summary: 'Acetate is ground and re-made into sheet; titanium and lenses are recycled separately.', steps: ['Send a recycling request.', 'Bring the frame to any boutique or post it with our prepaid envelope.', 'Acetate, metal and lenses are separated and recycled.', 'You receive 15% off your next frame.'], partner: 'Maison Lunel take-back', cost: '15% off your next frame', time: 'Any boutique or by post' }),
  }),
  watches: (co) => ({
    repair: svc(co, { summary: 'Full servicing, new straps, crystals and crowns by certified watchmakers, so it runs for generations.', steps: ['Send a service request here and describe what needs doing.', 'We reply within 2 working days with a quote and an insured shipping box.', 'Our watchmakers service the movement and test it for 7 days.', 'It comes back with a new 2-year service warranty.'], partner: 'Valdier Service Centre', cost: 'Full service from €690; straps from €220', time: '4–6 weeks', note: 'Every service is recorded in the passport.' }),
    resell: svc(co, { summary: 'Resell it as Certified Pre-Owned: the passport proves its history to the next owner.', steps: ['Send a resale request and describe the condition.', 'We inspect and service it and suggest a fair price.', 'It is listed with its passport; ownership moves to the buyer when it sells.', 'You are paid once the buyer confirms receipt.'], partner: 'Valdier Certified Pre-Owned', cost: 'Up to 80% of the sale price', time: 'Paid within 5 days of the sale', note: 'Box and papers raise the price; the passport counts as papers.' }),
    rent: svc(co, { enabled: false, summary: 'Not offered for watches.' }),
    recycle: svc(co, { summary: 'At the end of its life we recover the gold, steel and movement parts.', steps: ['Send a recycling request.', 'Bring it to any boutique or post it insured.', 'Metals are refined and reused; nothing goes to landfill.', 'You receive a voucher for your next watch.'], partner: 'Valdier take-back', cost: '€300 voucher', time: 'Any boutique or by post' }),
  }),
};
const CARE = {
  shoes: { iconIds: [], description: 'Rest each pair for a day between wears and keep cedar shoe trees in them.', tips: ['Use cedar shoe trees after every wear', 'Rest each pair for a day between wears', 'Brush off dust and polish with cream every few weeks', 'Let wet shoes dry slowly, away from heaters', 'Resole before the welt wears through'] },
  suede: { iconIds: [], description: 'Brush suede with a soft brush and protect it with a spray before the first wear.', tips: ['Spray with suede protector before the first wear', 'Brush with a soft suede brush after wearing', 'Use cedar shoe trees after every wear', 'Let wet suede dry slowly, then brush it up', 'Remove marks with a suede eraser'] },
  sneaker: { iconIds: [], description: 'Wipe the leather with a damp cloth and keep the soles clean.', tips: ['Wipe with a damp cloth after wearing', 'Clean the soles with mild soap and a soft brush', 'Use shoe trees to keep the shape', 'Never put them in a washing machine', 'Treat the leather with cream once a month'] },
  glasses: { iconIds: [], description: 'Clean the lenses with the microfibre cloth and keep the frame in its case.', tips: ['Clean lenses with the microfibre cloth and lens spray', 'Take them off and put them on with both hands', 'Keep them in the case when not worn', 'Never leave them in a hot car', 'Have the hinges adjusted once a year'] },
  watch: { iconIds: [], description: 'Service every 5 years. Keep away from strong magnets.', tips: ['Service every 5 years at an authorised centre', 'Keep away from strong magnets (speakers, phone cases)', 'Screw the crown down before swimming', 'Rinse with fresh water after salt water', 'Clean the case and bracelet with a soft dry cloth'] },
};

// ---------- Categories ----------
const CATS = [['dress shoes', 'Dress shoes', 'DRS'], ['boots', 'Boots', 'BTS'], ['loafers', 'Loafers', 'LOF'], ['sneakers', 'Sneakers', 'SNK'],
  ['sunglasses', 'Sunglasses', 'SUN'], ['eyeglasses', 'Eyeglasses', 'OPT'],
  ['chronographs', 'Chronographs', 'CHR'], ['dive watches', 'Dive watches', 'DIV'], ['dress watches', 'Dress watches', 'DRW']];

// ---------- Products ----------
const EU = (stock) => ['39', '40', '41', '42', '43', '44', '45'].map((label, i) => ({ label, floor: stock[i] || 0, back: Math.max(0, 6 - (stock[i] || 0)) }));
const ONE = (label, floor, back) => [{ label, floor, back }];
const LWG = { title: 'Leather Working Group — Gold', issuer: 'Leather Working Group', content: 'The tannery meets the highest LWG rating for water, energy and chemical management.', validUntil: '2027-09-30' };
const CE_SUN = { title: 'CE — sunglasses, filter category 3 (ISO 12312-1)', issuer: 'Notified body 0082', content: 'Full UV400 protection; suitable for bright sunlight. Not for driving at night.', validUntil: '2031-01-31' };
const ISO_FRAME = { title: 'Spectacle frame standard (ISO 12870)', issuer: 'Notified body 0082', content: 'Tested for hinge strength, nickel release and dimensional stability.', validUntil: '2031-01-31' };
const COSC = { title: 'Chronometer certificate (COSC)', issuer: 'Contrôle Officiel Suisse des Chronomètres', content: 'Movement tested for 15 days in 5 positions and 3 temperatures: −4/+6 seconds a day.', validUntil: '' };
const DIVER = { title: "Diver's watch standard (ISO 6425)", issuer: 'Valdier test laboratory', content: 'Tested to 125% of its rated depth, with luminous markings and a unidirectional bezel.', validUntil: '' };
const SWISS = { title: 'Swiss made', issuer: 'Federation of the Swiss Watch Industry', content: 'Movement assembled, cased and finally inspected in Switzerland.', validUntil: '' };
const SHOE_MAT = (upper, upperPct, lining = 'Calf leather lining') => [[upper, upperPct, 'Santa Croce sull’Arno, Italy', 'Conceria Arno (tannery)'], [lining, 14, 'Arzignano, Italy', 'Conceria Chiampo'], ['Oak-bark tanned leather sole', 100 - upperPct - 14 - 4, 'Bavaria, Germany', 'Rendenbach-style bark tannery'], ['Cork filling and welt', 4, 'Alentejo, Portugal', 'Montado cork cooperative']];
const SHOE_ROUTE = ['Montegranaro, Italy', 'Tokyo, Japan', 'Sea', '19,500 km', '14 kg CO₂e', '0.44 kg CO₂e'];
const GLASS_ROUTE = ['Morez, France', 'Tokyo, Japan', 'Air', '9,900 km', '2.6 kg CO₂e', '1.2 kg CO₂e'];
const WATCH_ROUTE = ['Le Sentier, Switzerland', 'Tokyo, Japan', 'Air', '9,700 km', '31 kg CO₂e', '2.3 kg CO₂e'];

const P = [
  // Varenne — shoes
  { co: 'shoes', slug: 'black-oxford', name: 'Black Cap-Toe Oxford', model: 'Goodyear-welted · box calf', sku: 'VRN-OX-BK01', cat: 'dress shoes', type: "Men's Oxford", color: 'Black', colorHex: '#1d1d1f', sizes: EU([2, 4, 6, 6, 5, 3, 1]), sizeSystem: 'EU', price: 1190, date: '2026-09-10', warranty: 2, care: 'shoes',
    detail: 'Full-grain black box calf\nCap toe with a closed lacing\nGoodyear-welted on a chiselled last\nOak-bark tanned leather sole\nCedar shoe trees included',
    about: 'The cap-toe Oxford every wardrobe is built on, cut from black box calf and Goodyear-welted by hand in Montegranaro. Around 200 steps and six weeks go into each pair; the welt means it can be resoled again and again. Its Digital Product Passport records the tannery, every repair and every change of owner.',
    facts: { material: 'Box calf upper, leather sole', fit: 'True to size, medium width', wash: 'Polish with cream; never machine wash', durability: 'Resolable — made to last 20+ years' },
    materials: SHOE_MAT('Full-grain box calf', 58), route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'cognac-oxford', name: 'Cognac Cap-Toe Oxford', model: 'Goodyear-welted · hand-burnished calf', sku: 'VRN-OX-CG02', cat: 'dress shoes', type: "Men's Oxford", color: 'Cognac', colorHex: '#9a4a1f', sizes: EU([1, 3, 5, 6, 4, 2, 1]), sizeSystem: 'EU', price: 1250, date: '2026-09-18', warranty: 2, care: 'shoes',
    detail: 'Hand-burnished cognac calf\nCap toe with a closed lacing\nGoodyear-welted\nOak-bark tanned leather sole',
    about: 'The same Oxford in a warm cognac calf, coloured and burnished by hand so each pair has its own depth of tone. Welted in Montegranaro and resolable for life.',
    facts: { material: 'Calf upper, leather sole', fit: 'True to size, medium width', wash: 'Polish with neutral or tan cream', durability: 'Resolable — made to last 20+ years' },
    materials: SHOE_MAT('Full-grain calf, hand-burnished', 58), route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'chestnut-brogue', name: 'Chestnut Wingtip Brogue', model: 'Full brogue · Goodyear-welted', sku: 'VRN-BR-CH03', cat: 'dress shoes', type: "Men's brogue", color: 'Chestnut', colorHex: '#7b3f1d', sizes: EU([1, 2, 4, 5, 4, 2, 0]), sizeSystem: 'EU', price: 1290, date: '2026-08-30', warranty: 2, care: 'shoes',
    detail: 'Chestnut calf with full broguing\nWingtip toe cap\nGoodyear-welted, leather sole\nRubber heel insert for grip',
    about: 'A full wingtip brogue with hand-punched detailing in chestnut calf. Dressy enough for a suit, relaxed enough for flannels and tweed.',
    facts: { material: 'Calf upper, leather sole', fit: 'True to size, medium width', wash: 'Polish with brown cream', durability: 'Resolable — made to last 20+ years' },
    materials: SHOE_MAT('Full-grain calf', 58), route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'tan-chelsea', name: 'Tan Chelsea Boot', model: 'Hand-lasted calf · crepe sole', sku: 'VRN-CB-TN04', cat: 'boots', type: 'Chelsea boot', color: 'Tan', colorHex: '#c98b5e', sizes: EU([2, 3, 5, 6, 5, 3, 1]), sizeSystem: 'EU', price: 1390, date: '2026-10-02', warranty: 2, care: 'shoes',
    detail: 'Vegetable-tanned tan calf\nElastic side gussets and pull tab\nStitched natural crepe sole\nUnlined vamp that moulds to the foot',
    about: 'A Chelsea boot in vegetable-tanned calf that darkens and softens as you wear it, on a stitched natural crepe sole. Made by hand in the Marche and fully re-craftable.',
    facts: { material: 'Vegetable-tanned calf, natural crepe sole', fit: 'Take your usual size', wash: 'Feed the leather with cream monthly', durability: 'Re-craftable — new sole in our atelier' },
    materials: [['Vegetable-tanned calf', 62, 'Santa Croce sull’Arno, Italy', 'Conceria Arno (tannery)'], ['Natural crepe rubber sole', 24, 'Kalutara, Sri Lanka', 'Kalutara crepe mill'], ['Elastic gussets', 6, 'Como, Italy', 'Elastici Lario'], ['Calf leather lining', 8, 'Arzignano, Italy', 'Conceria Chiampo']], route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'sand-chelsea', name: 'Sand Suede Chelsea Boot', model: 'Water-repellent suede · rubber sole', sku: 'VRN-CB-SD05', cat: 'boots', type: 'Chelsea boot', color: 'Sand', colorHex: '#cdb89a', sizes: EU([1, 3, 4, 5, 4, 2, 1]), sizeSystem: 'EU', price: 1150, date: '2026-10-08', warranty: 2, care: 'suede',
    detail: 'Water-repellent calf suede\nElastic side gussets\nCommando-grip rubber sole\nGoodyear-welted',
    about: 'A light sand suede Chelsea on a grippy rubber sole, treated to shrug off rain. Goodyear-welted, so the sole can be replaced when it wears.',
    facts: { material: 'Calf suede, rubber sole', fit: 'Take your usual size', wash: 'Brush and protect with suede spray', durability: 'Resolable' },
    materials: [['Calf suede (water-repellent)', 60, 'Arzignano, Italy', 'Conceria Chiampo'], ['Natural rubber sole', 22, 'Vicenza, Italy', 'Suolificio Berico'], ['Elastic gussets', 6, 'Como, Italy', 'Elastici Lario'], ['Calf leather lining', 12, 'Arzignano, Italy', 'Conceria Chiampo']], route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'black-loafer', name: 'Black Penny Loafer', model: 'Hand-sewn moccasin · polished calf', sku: 'VRN-LF-BK06', cat: 'loafers', type: 'Penny loafer', color: 'Black', colorHex: '#1d1d1f', sizes: EU([2, 3, 5, 5, 4, 2, 1]), sizeSystem: 'EU', price: 990, date: '2026-09-25', warranty: 2, care: 'shoes',
    detail: 'Polished black calf\nHand-sewn moccasin apron\nPenny strap\nBlake-stitched leather sole',
    about: 'A sleek penny loafer in polished black calf with a hand-sewn moccasin apron. Light and flexible from the first wear, smart enough for the office.',
    facts: { material: 'Polished calf, leather sole', fit: 'Half a size down from your usual', wash: 'Polish with black cream', durability: 'Resolable (Blake stitch)' },
    materials: SHOE_MAT('Polished calf', 62), route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'brown-loafer', name: 'Brown Penny Loafer', model: 'Hand-sewn moccasin · waxed calf', sku: 'VRN-LF-BR07', cat: 'loafers', type: 'Penny loafer', color: 'Brown', colorHex: '#7a4a2a', sizes: EU([1, 3, 4, 6, 4, 2, 1]), sizeSystem: 'EU', price: 990, date: '2026-09-27', warranty: 2, care: 'shoes',
    detail: 'Waxed brown calf\nHand-sewn moccasin apron\nPenny strap\nBlake-stitched leather sole',
    about: 'The penny loafer in a waxed brown calf that takes on a rich patina. Made for summer suits, chinos and denim alike.',
    facts: { material: 'Waxed calf, leather sole', fit: 'Half a size down from your usual', wash: 'Polish with brown wax', durability: 'Resolable (Blake stitch)' },
    materials: SHOE_MAT('Waxed calf', 62), route: SHOE_ROUTE, certs: [LWG] },
  { co: 'shoes', slug: 'white-sneaker', name: 'White Leather Sneaker', model: 'Nappa calf · stitched rubber cupsole', sku: 'VRN-SN-WH08', cat: 'sneakers', type: 'Low-top sneaker', color: 'White', colorHex: '#f4f2ee', sizes: EU([3, 5, 6, 6, 5, 4, 2]), sizeSystem: 'EU', price: 690, date: '2026-10-12', warranty: 2, care: 'sneaker',
    detail: 'Soft white nappa calf\nTonal waxed cotton laces\nStitched natural rubber cupsole\nLeather lining and insole',
    about: 'A minimal low-top in soft white nappa on a stitched rubber cupsole, made in the same workshop as our dress shoes. The sole is stitched, not glued, so it can be replaced.',
    facts: { material: 'Nappa calf, rubber cupsole', fit: 'True to size', wash: 'Wipe clean; never machine wash', durability: 'Replaceable stitched sole' },
    materials: [['Nappa calf', 56, 'Arzignano, Italy', 'Conceria Chiampo'], ['Natural rubber cupsole', 30, 'Vicenza, Italy', 'Suolificio Berico'], ['Calf leather lining', 12, 'Arzignano, Italy', 'Conceria Chiampo'], ['Waxed cotton laces', 2, 'Biella, Italy', 'Lanificio Biellese']], route: SHOE_ROUTE, certs: [LWG] },
  // Maison Lunel — eyewear
  { co: 'glasses', slug: 'havana-sun', name: 'Havana Acetate Sunglasses', model: 'Hand-polished acetate · brown lenses', sku: 'LNL-SU-HV01', cat: 'sunglasses', type: "Acetate sunglasses", color: 'Havana', colorHex: '#8b5a2b', sizes: ONE('49-22-145', 14, 6), sizeSystem: 'Frame', price: 540, date: '2026-09-05', warranty: 2, care: 'glasses',
    detail: 'Cellulose acetate, polished by hand for 3 days\nBrown mineral glass lenses, UV400\nFive-barrel hinges\nLeather case and microfibre cloth',
    about: 'A bold havana frame cut from a block of plant-based acetate and polished by hand for three days in our Morez workshop. Mineral glass lenses give true colours and full UV400 protection.',
    facts: { material: 'Plant-based acetate, mineral glass', fit: 'Lens 49 mm, bridge 22 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Hinges and lenses replaceable' },
    materials: [['Cellulose acetate', 78, 'Mazzuchelli, Varese, Italy', 'Acetati Varesini'], ['Mineral glass lenses', 16, 'Jena, Germany', 'Thuringia optical glassworks'], ['Nickel-free hinges and core wire', 6, 'Morez, France', 'Charnières du Jura']], route: GLASS_ROUTE, certs: [CE_SUN] },
  { co: 'glasses', slug: 'round-titanium-sun', name: 'Round Titanium Sunglasses', model: 'Pure titanium · rose gradient lenses', sku: 'LNL-SU-TI02', cat: 'sunglasses', type: "Round sunglasses", color: 'Rose gold', colorHex: '#c9a27e', sizes: ONE('50-21-145', 10, 5), sizeSystem: 'Frame', price: 620, date: '2026-09-12', warranty: 2, care: 'glasses',
    detail: 'Pure titanium frame, 16 g\nRose gradient lenses, UV400\nAdjustable titanium nose pads\nIP rose-gold finish',
    about: 'A fine round frame in pure titanium, so light you forget you are wearing it. The frame is milled in Sabae, Japan, and finished in our Jura workshop.',
    facts: { material: 'Pure titanium, polycarbonate lenses', fit: 'Lens 50 mm, bridge 21 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Nose pads and lenses replaceable' },
    materials: [['Pure titanium', 70, 'Sabae, Fukui, Japan', 'Sabae titanium works'], ['Gradient lenses', 25, 'Jena, Germany', 'Thuringia optical glassworks'], ['Silicone nose pads', 5, 'Morez, France', 'Atelier du Jura']], route: GLASS_ROUTE, certs: [CE_SUN] },
  { co: 'glasses', slug: 'gold-pilot-sun', name: 'Gold Pilot Sunglasses', model: 'Double bridge · blue mirror lenses', sku: 'LNL-SU-GP03', cat: 'sunglasses', type: "Pilot sunglasses", color: 'Gold', colorHex: '#c8a45a', sizes: ONE('58-15-145', 8, 4), sizeSystem: 'Frame', price: 680, date: '2026-10-01', warranty: 2, care: 'glasses',
    detail: 'Titanium frame with double bridge\nBlue mirror lenses, UV400\n18k gold plating\nAcetate temple tips',
    about: 'A square pilot frame with a double bridge, plated in 18k gold, with blue mirror lenses. Built in titanium so it stays light and does not corrode.',
    facts: { material: 'Titanium, 18k gold plating', fit: 'Lens 58 mm, bridge 15 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Plating renewable in our atelier' },
    materials: [['Titanium', 64, 'Sabae, Fukui, Japan', 'Sabae titanium works'], ['Mirror lenses', 28, 'Jena, Germany', 'Thuringia optical glassworks'], ['18k gold plating', 2, 'Pforzheim, Germany', 'Pforzheim plating house'], ['Acetate temple tips', 6, 'Mazzuchelli, Varese, Italy', 'Acetati Varesini']], route: GLASS_ROUTE, certs: [CE_SUN] },
  { co: 'glasses', slug: 'silver-aviator-sun', name: 'Silver Aviator Sunglasses', model: 'Titanium aviator · grey polarised lenses', sku: 'LNL-SU-AV04', cat: 'sunglasses', type: "Aviator sunglasses", color: 'Silver', colorHex: '#b9bcc0', sizes: ONE('59-14-140', 12, 6), sizeSystem: 'Frame', price: 590, date: '2026-08-22', warranty: 2, care: 'glasses',
    detail: 'Titanium aviator frame\nGrey polarised lenses, UV400\nAdjustable nose pads\nSpring hinges',
    about: 'The aviator, refined: a titanium frame with polarised grey lenses that cut glare on water and roads.',
    facts: { material: 'Titanium, polarised lenses', fit: 'Lens 59 mm, bridge 14 mm, temples 140 mm', wash: 'Clean with the microfibre cloth', durability: 'Lenses and hinges replaceable' },
    materials: [['Titanium', 66, 'Sabae, Fukui, Japan', 'Sabae titanium works'], ['Polarised lenses', 30, 'Jena, Germany', 'Thuringia optical glassworks'], ['Silicone nose pads', 4, 'Morez, France', 'Atelier du Jura']], route: GLASS_ROUTE, certs: [CE_SUN] },
  { co: 'glasses', slug: 'havana-round-optical', name: 'Havana Round Optical Frame', model: 'Acetate panto · titanium bridge', sku: 'LNL-OP-HV05', cat: 'eyeglasses', type: "Panto frame", color: 'Havana', colorHex: '#8b5a2b', sizes: ONE('47-21-145', 12, 6), sizeSystem: 'Frame', price: 480, date: '2026-09-15', warranty: 2, care: 'glasses',
    detail: 'Hand-polished havana acetate\nPanto shape, keyhole bridge\nReady for prescription lenses\nFive-barrel hinges',
    about: 'A softly round panto frame in havana acetate with a keyhole bridge, made to take your prescription lenses. Each frame is polished by hand.',
    facts: { material: 'Plant-based acetate', fit: 'Lens 47 mm, bridge 21 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Lenses can be changed any time' },
    materials: [['Cellulose acetate', 92, 'Mazzuchelli, Varese, Italy', 'Acetati Varesini'], ['Nickel-free hinges and core wire', 8, 'Morez, France', 'Charnières du Jura']], route: GLASS_ROUTE, certs: [ISO_FRAME] },
  { co: 'glasses', slug: 'gold-wire-optical', name: 'Gold Round Wire Frame', model: 'Beta-titanium · 9 g', sku: 'LNL-OP-GW06', cat: 'eyeglasses', type: "Round wire frame", color: 'Gold', colorHex: '#b08d57', sizes: ONE('48-20-145', 10, 5), sizeSystem: 'Frame', price: 560, date: '2026-10-05', warranty: 2, care: 'glasses',
    detail: 'Beta-titanium round wire frame, 9 g\nAdjustable nose pads\nReady for prescription lenses\nGold IP finish',
    about: 'A thin round wire frame in flexible beta-titanium with a gold finish — a classic that suits almost every face.',
    facts: { material: 'Beta-titanium', fit: 'Lens 48 mm, bridge 20 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Flexible, hard to bend out of shape' },
    materials: [['Beta-titanium', 94, 'Sabae, Fukui, Japan', 'Sabae titanium works'], ['Silicone nose pads', 6, 'Morez, France', 'Atelier du Jura']], route: GLASS_ROUTE, certs: [ISO_FRAME] },
  { co: 'glasses', slug: 'black-round-optical', name: 'Black Round Optical Frame', model: 'Acetate round · keyhole bridge', sku: 'LNL-OP-BK07', cat: 'eyeglasses', type: "Round acetate frame", color: 'Black', colorHex: '#1d1d1f', sizes: ONE('49-20-145', 14, 6), sizeSystem: 'Frame', price: 450, date: '2026-10-10', warranty: 2, care: 'glasses',
    detail: 'Hand-polished black acetate\nRound shape, keyhole bridge\nReady for prescription lenses\nFive-barrel hinges',
    about: 'A round frame in deep black acetate — graphic, timeless and easy to wear every day.',
    facts: { material: 'Plant-based acetate', fit: 'Lens 49 mm, bridge 20 mm, temples 145 mm', wash: 'Clean with the microfibre cloth', durability: 'Lenses can be changed any time' },
    materials: [['Cellulose acetate', 92, 'Mazzuchelli, Varese, Italy', 'Acetati Varesini'], ['Nickel-free hinges and core wire', 8, 'Morez, France', 'Charnières du Jura']], route: GLASS_ROUTE, certs: [ISO_FRAME] },
  // Valdier — watches
  { co: 'watches', slug: 'racing-chrono', name: 'Racing Chronograph 40', model: 'Automatic chronograph · panda dial', sku: 'VLD-CH-RC01', cat: 'chronographs', type: "Automatic", color: 'Silver dial, red bezel', colorHex: '#c8352b', sizes: ONE('40 mm', 3, 2), sizeSystem: 'Case', price: 9800, date: '2026-09-08', warranty: 5, care: 'watch',
    detail: 'In-house automatic chronograph calibre, 60 h reserve\n40 mm stainless steel case\nRed aluminium tachymeter bezel\nSapphire crystal, 100 m water resistant',
    about: 'A racing chronograph with a silver-and-green panda dial and a red tachymeter bezel, driven by our in-house column-wheel calibre. Each watch is regulated for 15 days before it leaves the Vallée de Joux.',
    facts: { material: 'Stainless steel, sapphire crystal', fit: '40 mm, fits 15–20 cm wrists', wash: 'Water resistant to 100 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel 904L', 84, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['Sapphire crystal', 8, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 8, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [COSC, SWISS] },
  { co: 'watches', slug: 'black-chrono', name: 'Black DLC Chronograph 44', model: 'Automatic chronograph · black DLC steel', sku: 'VLD-CH-BK02', cat: 'chronographs', type: "Automatic", color: 'Black', colorHex: '#1c1c1c', sizes: ONE('44 mm', 2, 2), sizeSystem: 'Case', price: 12500, date: '2026-09-20', warranty: 5, care: 'watch',
    detail: 'In-house automatic chronograph calibre\n44 mm steel case with black DLC coating\nRetrograde seconds counter\nSapphire crystal, 100 m water resistant',
    about: 'A bold 44 mm chronograph in black DLC-coated steel, harder than bare steel and resistant to scratches, with a retrograde seconds counter.',
    facts: { material: 'DLC-coated steel, sapphire crystal', fit: '44 mm, fits 17–22 cm wrists', wash: 'Water resistant to 100 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel with DLC coating', 85, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['Sapphire crystal', 7, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 8, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [COSC, SWISS] },
  { co: 'watches', slug: 'steel-chrono', name: 'Steel Chronograph 42', model: 'Automatic chronograph · grey dial', sku: 'VLD-CH-ST03', cat: 'chronographs', type: "Automatic", color: 'Grey dial, gold hands', colorHex: '#8a8d91', sizes: ONE('42 mm', 3, 3), sizeSystem: 'Case', price: 8900, date: '2026-08-28', warranty: 5, care: 'watch',
    detail: 'Automatic chronograph calibre, 48 h reserve\n42 mm brushed and polished steel\nGrey dial with gold-tone hands\nSteel bracelet with folding clasp',
    about: 'A 42 mm steel chronograph with a grey dial, gold-tone hands and a brushed bracelet. Built for every day, for decades.',
    facts: { material: 'Stainless steel, sapphire crystal', fit: '42 mm, steel bracelet', wash: 'Water resistant to 100 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel 904L', 86, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['Sapphire crystal', 7, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 7, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [COSC, SWISS] },
  { co: 'watches', slug: 'diver-300', name: 'Professional Diver 300', model: 'Automatic · 300 m · orange strap', sku: 'VLD-DV-PR04', cat: 'dive watches', type: "Automatic, 300 m", color: 'Black dial, orange strap', colorHex: '#e8641e', sizes: ONE('42 mm', 4, 3), sizeSystem: 'Case', price: 7900, date: '2026-10-03', warranty: 5, care: 'watch',
    detail: 'Automatic calibre, 70 h reserve\n42 mm steel case, screw-down crown\nUnidirectional bezel, luminous markers\nWater resistant to 300 m, orange rubber strap',
    about: 'A professional diver’s watch tested to 375 m, with a unidirectional bezel, luminous markers and a bright orange strap that is easy to see underwater.',
    facts: { material: 'Stainless steel, sapphire, FKM rubber', fit: '42 mm, fits 15–21 cm wrists', wash: 'Water resistant to 300 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel 904L', 70, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['FKM rubber strap', 18, 'Lombardy, Italy', 'Gomma Lombarda'], ['Sapphire crystal', 6, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 6, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [DIVER, COSC, SWISS] },
  { co: 'watches', slug: 'gmt-diver', name: 'GMT Diver 41', model: 'Automatic GMT · blue and red bezel', sku: 'VLD-DV-GM05', cat: 'dive watches', type: "Automatic GMT, 200 m", color: 'Blue and red bezel', colorHex: '#2b3f8c', sizes: ONE('41 mm', 2, 2), sizeSystem: 'Case', price: 8600, date: '2026-10-15', warranty: 5, care: 'watch',
    detail: 'Automatic GMT calibre\n41 mm steel case\nBlue-and-red 24-hour bezel\nWater resistant to 200 m',
    about: 'A travelling diver with a second time zone on its blue-and-red 24-hour bezel. Read home time and local time at a glance.',
    facts: { material: 'Stainless steel, sapphire crystal', fit: '41 mm, steel bracelet', wash: 'Water resistant to 200 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel 904L', 84, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['Aluminium bezel insert', 4, 'Jura, Switzerland', 'Jura crystal works'], ['Sapphire crystal', 6, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 6, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [DIVER, SWISS] },
  { co: 'watches', slug: 'white-dress', name: 'Classic Dress Watch 38', model: 'Hand-wound · rose gold · leather strap', sku: 'VLD-DR-WH06', cat: 'dress watches', type: "Hand-wound", color: 'White dial, rose gold', colorHex: '#c99a7d', sizes: ONE('38 mm', 3, 2), sizeSystem: 'Case', price: 14200, date: '2026-09-30', warranty: 5, care: 'watch',
    detail: 'Hand-wound calibre, 6.8 mm thin\n38 mm 18k rose gold case\nWhite lacquered dial with baton markers\nBrown alligator-pattern calf strap',
    about: 'A thin dress watch in 18k rose gold with a pure white lacquered dial. Hand-wound, so it slips under any cuff.',
    facts: { material: '18k rose gold, sapphire crystal', fit: '38 mm, leather strap', wash: 'Splash resistant (30 m)', durability: 'Service every 5 years' },
    materials: [['18k rose gold (recycled)', 78, 'Mendrisio, Switzerland', 'Ticino gold refinery'], ['Calf leather strap', 12, 'Arzignano, Italy', 'Conceria Chiampo'], ['Sapphire crystal', 4, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 6, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [SWISS] },
  { co: 'watches', slug: 'silver-dress', name: 'Silver Dress Watch 36', model: 'Automatic · champagne dial · leather', sku: 'VLD-DR-SV07', cat: 'dress watches', type: "Automatic", color: 'Champagne dial', colorHex: '#d9c9a3', sizes: ONE('36 mm', 4, 2), sizeSystem: 'Case', price: 6400, date: '2026-10-20', warranty: 5, care: 'watch',
    detail: 'Automatic calibre, 50 h reserve\n36 mm polished steel case\nChampagne sunburst dial\nGrey crocodile-pattern calf strap',
    about: 'A neat 36 mm dress watch with a champagne sunburst dial that changes with the light.',
    facts: { material: 'Stainless steel, sapphire crystal', fit: '36 mm, leather strap', wash: 'Water resistant to 50 m', durability: 'Service every 5 years' },
    materials: [['Stainless steel 904L', 74, 'Biel/Bienne, Switzerland', 'Bienne steelworks'], ['Calf leather strap', 14, 'Arzignano, Italy', 'Conceria Chiampo'], ['Sapphire crystal', 6, 'Jura, Switzerland', 'Jura crystal works'], ['Movement parts', 6, 'Le Sentier, Switzerland', 'Valdier manufacture']], route: WATCH_ROUTE, certs: [SWISS] },
];

const CITIES = [['Japan', 'Tokyo', 'Tokyo', 35.68, 139.76, 30], ['Japan', 'Osaka', 'Osaka', 34.69, 135.5, 10], ['United States', 'New York', 'New York', 40.71, -74.0, 12], ['United States', 'California', 'Los Angeles', 34.05, -118.24, 6], ['Germany', 'Berlin', 'Berlin', 52.52, 13.4, 6], ['France', 'Île-de-France', 'Paris', 48.86, 2.35, 9], ['United Kingdom', 'England', 'London', 51.51, -0.13, 7], ['Switzerland', 'Geneva', 'Geneva', 46.2, 6.14, 6], ['Singapore', 'Singapore', 'Singapore', 1.35, 103.82, 5], ['Hong Kong', 'Hong Kong', 'Hong Kong', 22.32, 114.17, 5], ['Italy', 'Lombardy', 'Milan', 45.46, 9.19, 6], ['United Arab Emirates', 'Dubai', 'Dubai', 25.2, 55.27, 4]];

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;

  // 1. Backup.
  const backup = {};
  for (const c of ['companies', 'brands', 'products', 'qrcodes', 'productidentifiers', 'pmcs', 'pmcidentifiers', 'scanrecords', 'productholdings', 'platformsettings']) backup[c] = await db.collection(c).find({}).toArray();
  const backupFile = `/home/ubuntu/backup-${dateKeyJst(new Date())}-seed-accessories.json`;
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

  // 4. Companies and their brands.
  const companyIds = {};
  for (const [key, c] of Object.entries(COMPANIES)) {
    let co = await Company.findOne({ email: c.email });
    if (!co) {
      co = await Company.create({ name: c.name, email: c.email, role: 'company', title: c.title, companyType: c.companyType, isVerified: true, emailVerified: true, profileCompleted: true, allowedEmailDomains: [], processSteps: c.steps.map(([entity, type]) => ({ entity, type })), brand: { name: c.brand.name, detail: c.brand.detail, websiteUrl: c.brand.websiteUrl, logoUrl: c.brand.logoUrl, coverUrl: c.brand.coverUrl } });
      console.log('company', c.name, String(co._id));
    }
    companyIds[key] = co._id;
    await Brand.updateOne({ company_id: co._id, nameKey: c.brand.name.toLowerCase() }, { $set: { name: c.brand.name, detail: c.brand.detail, tagline: c.brand.tagline, websiteUrl: c.brand.websiteUrl, logoUrl: c.brand.logoUrl, coverUrl: c.brand.coverUrl } }, { upsert: true });
  }

  // 5. Products.
  const products = [];
  for (const [i, d] of P.entries()) {
    const co = COMPANIES[d.co];
    const companyId = companyIds[d.co];
    const gtin = ean13(`4560471${String(100 + i).padStart(5, '0')}`);
    let prod = await Product.findOne({ skuStyleNumber: d.sku, is_deleted: { $ne: true } });
    if (!prod) {
      const [from, to, mode, distance, co2p, co2t] = d.route;
      const brandInfo = { name: co.brand.name, detail: co.brand.detail, websiteUrl: co.brand.websiteUrl, logoUrl: co.brand.logoUrl, coverUrl: co.brand.coverUrl };
      const madeIn = from;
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
        disposal: { repairUrl: co.service.web, reuseUrl: co.service.web, rentalUrl: '', disposeUrl: co.service.web },
        circularity: CIRCULARITY[d.co](co),
        traceabilityEsg: { madeIn, originCountry: madeIn.split(', ').pop(), materialOrigins: d.materials.map(([m, , country, companyName]) => ({ material: m, country, companyName, icon: '' })), shippingLog: `Shipped from ${from} to ${to}`, distance, co2Production: co2p, co2Transportation: co2t, route: { origin: from, destination: to, mode, emissions: co2t } },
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

  // 6. Codes: QR, barcode, GS1 Digital Link, RFID; the company holds the stock.
  for (const p of products) {
    const { doc, gtin, companyId, index } = p;
    if (doc.total_minted_amount >= QR_PER_PRODUCT) continue;
    const haveQr = await QRcode.countDocuments({ product_id: doc._id });
    for (let q = haveQr + 1; q <= QR_PER_PRODUCT; q++) {
      await QRcode.create({ product_id: doc._id, company_id: companyId, qrcode_id: q });
      await resolvePmc({ product_id: doc._id, company_id: companyId, qrcode_id: q, source_type: 'qr', raw_value: buildPublicProductUrl(doc._id, q) });
    }
    await ProductIdentifier.create({ product_id: doc._id, company_id: companyId, source_type: 'barcode', raw_value: gtin, gtin, note: 'Box label (EAN-13)' });
    for (let q = 1; q <= 5; q++) {
      const link = buildGs1DigitalLink(`0${gtin}`, q);
      await ProductIdentifier.create({ product_id: doc._id, company_id: companyId, source_type: 'gs1dl', raw_value: link, gtin: `0${gtin}`, note: `Item #${q}` });
      await resolvePmc({ product_id: doc._id, company_id: companyId, qrcode_id: q, source_type: 'gs1dl', raw_value: link });
    }
    for (let q = 1; q <= RFID_PER_PRODUCT; q++) {
      const epc = `30340F${(0x4B00 + index).toString(16).toUpperCase()}${String(q).padStart(12, '0')}`.slice(0, 24).padEnd(24, '0');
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
    for (let i = 0; i < 620; i++) {
      const p = weighted(products.map((x, k) => [x, 3 + ((k * 7) % 9)]));
      const daysAgo = Math.floor(Math.pow(rnd(), 1.7) * 60);
      scan(p, 1 + Math.floor(rnd() * QR_PER_PRODUCT), now - daysAgo * 86400000 - Math.floor(rnd() * 86400000 * 0.9), weighted(CITIES.map((c) => [c, c[5]])));
    }
    for (let i = 0; i < 20; i++) scan(pick(products), 1 + Math.floor(rnd() * QR_PER_PRODUCT), now - Math.floor(rnd() * 8 * 3600000), weighted(CITIES.map((c) => [c, c[5]])));
    await ScanRecord.insertMany(docs);
    console.log('scans', docs.length);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
