// Draws the ready-made staff avatars (assets/avatars/*.png). Run once:
// node scripts/make-avatars.js
const sharp = require('sharp');
const path = require('path');
const S = 320;
const bg = (c) => `<rect width="320" height="320" fill="${c}"/>`;
const eye = (x, y, r = 9) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#2b2f36"/><circle cx="${x + 3}" cy="${y - 3}" r="${r / 3}" fill="#fff"/>`;
const person = (c) => `<circle cx="160" cy="128" r="52" fill="${c}"/><path d="M58 320c0-68 44-112 102-112s102 44 102 112z" fill="${c}"/>`;
const mouth = (y) => `<path d="M160 ${y}v10M160 ${y + 10}q-12 14-24 4M160 ${y + 10}q12 14 24 4" stroke="#2b2f36" stroke-width="5" fill="none" stroke-linecap="round"/>`;
const bars = (cs, vertical) => cs.map((c, i) => (vertical ? `<rect x="${(i * S) / 3}" width="${S / 3 + 1}" height="320" fill="${c}"/>` : `<rect y="${(i * S) / 3}" width="320" height="${S / 3 + 1}" fill="${c}"/>`)).join('');
const A = {
  white: bg('#ffffff') + person('#d3d9e0'),
  'light-grey': bg('#e6eaee') + person('#ffffff'),
  grey: bg('#8b95a1') + person('#eef1f4'),
  ocean: `${bg('#cfe6f5')}<circle cx="226" cy="84" r="30" fill="#fff"/><path d="M0 170q40-26 80 0t80 0 80 0 80 0v150H0z" fill="#6fb1d8"/><path d="M0 214q40-26 80 0t80 0 80 0 80 0v106H0z" fill="#3c86b8"/><path d="M0 262q40-26 80 0t80 0 80 0 80 0v58H0z" fill="#1f5f8e"/>`,
  mountain: `${bg('#dbe8f2')}<path d="M-20 320 120 110l140 210z" fill="#7c93a8"/><path d="M120 110 84 164l22-8 16 14 18-14 18 8z" fill="#fff"/><path d="M90 320 226 150l130 170z" fill="#4f677d"/><path d="M226 150l-32 40 20-6 14 12 14-12 14 4z" fill="#fff"/>`,
  forest: `${bg('#dfeade')}<path d="M0 268h320v52H0z" fill="#7f9b7c"/>${[[84, 1], [236, 1], [160, 1.35]].map(([x, k]) => `<g transform="translate(${x} 276) scale(${k})"><rect x="-6" y="-26" width="12" height="28" fill="#7a5c45"/><path d="M0-150 38-84H18l32 58h-100l32-58h-20z" fill="#3f6b52"/></g>`).join('')}`,
  sunset: `<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#f3d9c4"/><stop offset="1" stop-color="#e9a98a"/></linearGradient></defs><rect width="320" height="320" fill="url(#g)"/><circle cx="160" cy="184" r="62" fill="#fff4e2"/><path d="M0 186h320v134H0z" fill="#8f6f7f"/><path d="M112 214h96M126 240h68M140 266h40" stroke="#fff4e2" stroke-width="8" stroke-linecap="round" opacity=".7"/>`,
  dunes: `${bg('#efe6d8')}<circle cx="92" cy="86" r="28" fill="#fff"/><path d="M0 206q90-70 180-14t140-22v150H0z" fill="#dcc4a0"/><path d="M0 262q110-66 200-10t120-18v86H0z" fill="#c2a378"/>`,
  bear: `${bg('#efe5da')}<circle cx="92" cy="104" r="36" fill="#8a6246"/><circle cx="228" cy="104" r="36" fill="#8a6246"/><circle cx="92" cy="104" r="18" fill="#c79f7f"/><circle cx="228" cy="104" r="18" fill="#c79f7f"/><circle cx="160" cy="176" r="98" fill="#8a6246"/><ellipse cx="160" cy="210" rx="46" ry="38" fill="#e3c9b1"/>${eye(122, 160)}${eye(198, 160)}<ellipse cx="160" cy="194" rx="15" ry="10" fill="#2b2f36"/>${mouth(204)}`,
  dog: `${bg('#dfe9f1')}<circle cx="160" cy="168" r="92" fill="#e9c9a0"/><path d="M82 98c-44 4-50 84-26 120 24 6 40-40 44-92z" fill="#a9784f"/><path d="M238 98c44 4 50 84 26 120-24 6-40-40-44-92z" fill="#a9784f"/><ellipse cx="160" cy="206" rx="44" ry="36" fill="#fff"/>${eye(124, 156)}${eye(196, 156)}<ellipse cx="160" cy="190" rx="16" ry="11" fill="#2b2f36"/>${mouth(201)}`,
  cat: `${bg('#ebe6ef')}<path d="M72 150 78 58l66 44zM248 150l-6-92-66 44z" fill="#7d8794"/><path d="M88 116l3-34 30 20zM232 116l-3-34-30 20z" fill="#e7c0c0"/><circle cx="160" cy="174" r="92" fill="#7d8794"/><ellipse cx="160" cy="208" rx="40" ry="30" fill="#e8ebee"/>${eye(122, 164, 10)}${eye(198, 164, 10)}<path d="M150 192h20l-10 11z" fill="#c58a8a"/>${mouth(203)}<path d="M100 204l-46-8M100 216l-46 6M220 204l46-8M220 216l46 6" stroke="#5a6470" stroke-width="4" stroke-linecap="round"/>`,
  fox: `${bg('#e4ece4')}<path d="M66 156 70 54l74 52zM254 156 250 54l-74 52z" fill="#c9733f"/><path d="M160 270c-60 0-104-52-100-128 40-32 160-32 200 0 4 76-40 128-100 128z" fill="#c9733f"/><path d="M160 270c-50 0-88-36-98-90 40 0 74 18 98 58 24-40 58-58 98-58-10 54-48 90-98 90z" fill="#fff"/>${eye(120, 168)}${eye(200, 168)}<ellipse cx="160" cy="244" rx="15" ry="11" fill="#2b2f36"/>`,
  rabbit: `${bg('#e9eef6')}<ellipse cx="122" cy="84" rx="24" ry="70" fill="#fff"/><ellipse cx="198" cy="84" rx="24" ry="70" fill="#fff"/><ellipse cx="122" cy="88" rx="11" ry="48" fill="#eccccc"/><ellipse cx="198" cy="88" rx="11" ry="48" fill="#eccccc"/><circle cx="160" cy="196" r="84" fill="#fff"/>${eye(128, 186)}${eye(192, 186)}<path d="M150 210h20l-10 11z" fill="#d79a9a"/>${mouth(221)}`,
  penguin: `${bg('#d8e8f3')}<ellipse cx="160" cy="186" rx="96" ry="112" fill="#2f3b4b"/><path d="M160 128c-60-50-92 14-66 76 14 60 118 60 132 0 26-62-6-126-66-76z" fill="#fff"/>${eye(130, 164)}${eye(190, 164)}<path d="M140 186h40l-20 24z" fill="#e2a24a"/>`,
  'flag-nl': bars(['#ae1c28', '#ffffff', '#21468b']),
  'flag-de': bars(['#1b1b1b', '#dd0000', '#ffce00']),
  'flag-fr': bars(['#0055a4', '#ffffff', '#ef4135'], true),
  'flag-it': bars(['#009246', '#ffffff', '#ce2b37'], true),
  'flag-es': `${bg('#f1bf00')}<rect width="320" height="80" fill="#aa151b"/><rect y="240" width="320" height="80" fill="#aa151b"/>`,
  'flag-jp': `${bg('#ffffff')}<circle cx="160" cy="160" r="82" fill="#bc002d"/>`,
};
(async () => {
  const out = path.join(__dirname, '../assets/avatars');
  // One at a time: many at once can hang libvips on Windows.
  for (const [k, body] of Object.entries(A)) {
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">${body}</svg>`)).png().toFile(path.join(out, `${k}.png`));
  }
  console.log(Object.keys(A).length, 'avatars');
})();
