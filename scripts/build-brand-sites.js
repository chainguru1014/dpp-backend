/* eslint-disable no-console */
// A simple one-page website for each demo brand (client 2026-11-30: the
// Website and Follow buttons need a working website). The brands are
// fictional, so their sites are ours: https://dpp.innosynch.com/site/<slug>/
// (nginx serves /home/ubuntu/brand-sites). Each page: the logo, the cover
// with the tagline, the story, the collection (each product opens its
// Digital Product Passport) and the services. Run on the server from the
// backend folder after products change: node scripts/build-brand-sites.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const OUT = '/home/ubuntu/brand-sites';
const APP = (process.env.PUBLIC_APP_URL || 'https://dpp.innosynch.com').replace(/\/+$/, '');
const FILES = 'https://api.innosynch.com/files/';
const SITES = [
  { slug: 'varenne', email: 'atelier@varenne-demo.example', accent: '#3b2a1e' },
  { slug: 'maison-lunel', email: 'atelier@lunel-demo.example', accent: '#22303f' },
  { slug: 'valdier', email: 'manufacture@valdier-demo.example', accent: '#1d2833' },
];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const price = (p) => (p.price ? new Intl.NumberFormat('en-IE', { style: 'currency', currency: p.currency || 'EUR', maximumFractionDigits: 0 }).format(p.price) : '');
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function page(brand, company, products, site) {
  const cats = [...new Set(products.map((p) => cap(String(p.itemCategory || ''))).filter(Boolean))];
  const services = (() => {
    const c = products[0]?.circularity || {};
    return ['repair', 'resell', 'recycle'].filter((k) => c[k]?.enabled).map((k) => ({ k, title: { repair: 'Repair', resell: 'Certified resale', recycle: 'Take-back and recycling' }[k], text: c[k].summary }));
  })();
  const cards = products.map((p) => `
      <a class="card" href="${APP}/product/${p._id}/1">
        <div class="ph"><img src="${FILES}${esc(p.images?.[0] || '')}" alt="${esc(p.name)}" loading="lazy"></div>
        <div class="meta"><span class="cat">${esc(cap(String(p.itemCategory || '')))}</span><span class="nm">${esc(p.name)}</span><span class="pr">${esc(price(p))}</span></div>
      </a>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(brand.name)} — ${esc(brand.tagline || '')}</title>
<meta name="description" content="${esc(brand.detail || '')}">
<link rel="icon" href="${FILES}${esc(brand.logoUrl)}">
<style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1c1c1e;background:#fafaf8}
header{display:flex;align-items:center;justify-content:center;padding:18px 20px;background:#fff;border-bottom:1px solid #ececea;position:sticky;top:0;z-index:2}
header img{height:46px}
.hero{position:relative;height:min(58vh,520px);overflow:hidden;background:#ddd}
.hero img{width:100%;height:100%;object-fit:cover;display:block}
.hero .cap{position:absolute;left:0;right:0;bottom:0;padding:40px 24px 28px;background:linear-gradient(transparent,rgba(0,0,0,.55));color:#fff;text-align:center}
.hero h1{margin:0;font:400 clamp(26px,4vw,40px)/1.2 Georgia,"Times New Roman",serif;letter-spacing:.04em}
.hero p{margin:8px 0 0;font-size:15px;letter-spacing:.2em;text-transform:uppercase;opacity:.9}
main{max-width:1080px;margin:0 auto;padding:40px 20px 56px}
.story{max-width:680px;margin:0 auto 44px;text-align:center;font:400 18px/1.7 Georgia,serif;color:#33363a}
h2{font:400 13px/1 -apple-system,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#6b6f76;text-align:center;margin:0 0 22px}
.cats{text-align:center;color:#6b6f76;font-size:14px;margin:-10px 0 24px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}
.card{display:block;background:#fff;border-radius:14px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 4px 16px rgba(0,0,0,.06);transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.10)}
.ph{aspect-ratio:4/5;background:#eef0f2}.ph img{width:100%;height:100%;object-fit:cover;display:block}
.meta{display:flex;flex-direction:column;gap:3px;padding:14px 16px 16px}
.cat{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#8a8f96}.nm{font-size:16px}.pr{font-size:15px;color:#4a4f57}
.svc{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:48px}
.svc div{background:#fff;border-radius:14px;padding:20px;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.svc h3{margin:0 0 6px;font:400 17px Georgia,serif;color:${site.accent}}.svc p{margin:0;font-size:14px;line-height:1.6;color:#4a4f57}
.dpp{margin:44px auto 0;max-width:680px;text-align:center;font-size:14px;line-height:1.7;color:#4a4f57}
footer{padding:28px 20px;text-align:center;font-size:13px;color:#8a8f96;border-top:1px solid #ececea;background:#fff}
</style></head><body>
<header><img src="${FILES}${esc(brand.logoUrl)}" alt="${esc(brand.name)}"></header>
<section class="hero"><img src="${FILES}${esc(brand.coverUrl)}" alt=""><div class="cap"><h1>${esc(brand.name)}</h1><p>${esc(brand.tagline || '')}</p></div></section>
<main>
  <p class="story">${esc(brand.detail || '')}.</p>
  <h2>The collection</h2>
  ${cats.length ? `<p class="cats">${esc(cats.join(' · '))}</p>` : ''}
  <div class="grid">${cards}
  </div>
  ${services.length ? `<div class="svc">${services.map((x) => `<div><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></div>`).join('')}</div>` : ''}
  <p class="dpp">Every ${esc(brand.name)} piece carries a Digital Product Passport: scan its tag to see where its materials come from, how it was made and how to care for it, repair it and pass it on.</p>
</main>
<footer>${esc(company.name)} · A demonstration brand on Yometel Digital Product Passport</footer>
</body></html>`;
}

(async () => {
  await mongoose.connect(process.env.DATABASE, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  for (const site of SITES) {
    const company = await db.collection('companies').findOne({ email: site.email });
    if (!company) { console.log('no company', site.email); continue; }
    const brand = await db.collection('brands').findOne({ company_id: company._id });
    const products = await db.collection('products').find({ company_id: company._id, is_deleted: { $ne: true } }).sort({ itemCategory: 1, price: -1 }).toArray();
    const url = `${APP}/site/${site.slug}/`;
    fs.mkdirSync(path.join(OUT, site.slug), { recursive: true });
    fs.writeFileSync(path.join(OUT, site.slug, 'index.html'), page(brand, company, products, site));
    // The brand's website everywhere it is copied.
    await db.collection('brands').updateOne({ _id: brand._id }, { $set: { websiteUrl: url } });
    await db.collection('companies').updateOne({ _id: company._id }, { $set: { 'brand.websiteUrl': url } });
    await db.collection('products').updateMany({ company_id: company._id }, { $set: { 'brandInfo.websiteUrl': url } });
    console.log(brand.name, url, products.length, 'products');
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
