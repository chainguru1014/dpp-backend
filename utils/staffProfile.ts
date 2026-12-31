// The optional parts of a staff profile (client 2026-12-24): profile photo or
// a ready-made avatar, LinkedIn link, WhatsApp number and contact card
// (vCard). Everything is optional and blank until the person fills it in.
const fs = require('fs');
const path = require('path');
const { API_BASE, savePrivate, removePrivate, photoLink } = require('./privateFiles');

// Ready-made avatars (assets/avatars/<key>.png, served at /avatars/).
const PRESETS = [
    ['white', 'White', 'Plain'], ['light-grey', 'Light grey', 'Plain'], ['grey', 'Grey', 'Plain'],
    ['ocean', 'Ocean', 'Nature'], ['mountain', 'Mountains', 'Nature'], ['forest', 'Forest', 'Nature'], ['sunset', 'Sunset', 'Nature'], ['dunes', 'Dunes', 'Nature'],
    ['bear', 'Bear', 'Animals'], ['dog', 'Dog', 'Animals'], ['cat', 'Cat', 'Animals'], ['fox', 'Fox', 'Animals'], ['rabbit', 'Rabbit', 'Animals'], ['penguin', 'Penguin', 'Animals'],
    ['flag-nl', 'Netherlands', 'Flags'], ['flag-de', 'Germany', 'Flags'], ['flag-fr', 'France', 'Flags'], ['flag-it', 'Italy', 'Flags'], ['flag-es', 'Spain', 'Flags'], ['flag-jp', 'Japan', 'Flags'],
].map(([key, label, group]) => ({ key, label, group, url: `${API_BASE}/avatars/${key}.png` }));
const isPreset = (key: any) => PRESETS.some((p) => p.key === key);

/** What is stored ("private:…", "preset:…", an older upload) as something a browser can show. */
const avatarUrl = (stored: any): string => {
    const v = String(stored || '');
    if (v.startsWith('preset:')) return isPreset(v.slice(7)) ? `${API_BASE}/avatars/${v.slice(7)}.png` : '';
    if (v.startsWith('private:')) return photoLink(v.slice(8));
    return v;
};

/** Deletes a photo that is no longer used (never a ready-made avatar). */
const removeAvatarFile = async (stored: any) => {
    const v = String(stored || '');
    if (!v || v.startsWith('preset:')) return;
    if (v.startsWith('private:')) { await removePrivate(v.slice(8)); return; }
    const base = path.basename(v);
    if (base) await fs.promises.unlink(path.join(__dirname, '../uploads', base)).catch(() => {});
};

const bad = (message: string, field: string) => Object.assign(new Error(message), { statusCode: 400, field });

/** A picture (data URL) -> a private 600 px JPEG, without its camera data. */
const savePhoto = async (dataUrl: any): Promise<string> => {
    const m = String(dataUrl || '').match(/^data:image\/(?:png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!m) throw bad('Please choose a JPG, PNG or WebP picture.', 'photo');
    const input = Buffer.from(m[1], 'base64');
    if (input.length > 10 * 1024 * 1024) throw bad('Please choose a picture under 10 MB.', 'photo');
    let out: Buffer;
    try {
        const sharp = require('sharp');
        out = await sharp(input).rotate().resize(600, 600, { fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer();
    } catch (e) {
        throw bad('This picture could not be used. Please try another one.', 'photo');
    }
    return `private:${await savePrivate(out, 'jpg')}`;
};

/** "linkedin.com/in/name/?utm=…" -> "https://www.linkedin.com/in/name"; '' when blank. */
const cleanLinkedin = (v: any): string => {
    const s = String(v ?? '').trim();
    if (!s) return '';
    const m = s.match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#\s<>"'\\]{2,100})\/?(?:[?#]\S*)?$/i);
    if (!m) throw bad('Please enter your LinkedIn profile link, for example https://www.linkedin.com/in/anna-muller.', 'linkedin');
    return `https://www.linkedin.com/in/${m[1]}`;
};

/** "+31 6 1234 5678" -> "+31612345678"; '' when blank. */
const cleanWhatsapp = (v: any): string => {
    const s = String(v ?? '').trim();
    if (!s) return '';
    const n = s.replace(/[\s().\-/]/g, '').replace(/^00/, '+');
    if (!/^\+[1-9]\d{6,14}$/.test(n)) throw bad('Please enter the number with its country code, for example +31612345678.', 'whatsapp');
    return n;
};
const whatsappLink = (n: any) => (n ? `https://wa.me/${String(n).replace(/\D/g, '')}` : '');

const contactView = (e: any) => ({ linkedin: e.linkedin || '', whatsapp: e.whatsapp || '', whatsappUrl: whatsappLink(e.whatsapp) });

/** Sets the contact fields present in a request body on an account. */
const applyContact = (actor: any, body: any) => {
    if (body?.linkedin !== undefined) actor.linkedin = cleanLinkedin(body.linkedin) || undefined;
    if (body?.whatsapp !== undefined) actor.whatsapp = cleanWhatsapp(body.whatsapp) || undefined;
};

// ---- Contact card (vCard 3.0, the version every phone reads) ----
const esc = (v: any) => String(v || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** Lines over 75 bytes are folded (RFC 2426), never inside a character. */
const fold = (line: string) => {
    let out = ''; let size = 0;
    for (const ch of line) {
        const n = Buffer.byteLength(ch);
        if (size + n > 74) { out += '\r\n '; size = 1; }
        out += ch; size += n;
    }
    return out;
};
const buildVcard = (p: { name: string, company?: string, email?: string, phone?: string, linkedin?: string }) => {
    const words = String(p.name || p.email || '').trim().split(/\s+/);
    const family = words.length > 1 ? words.pop() : '';
    return ['BEGIN:VCARD', 'VERSION:3.0',
        `N:${esc(family)};${esc(words.join(' '))};;;`,
        `FN:${esc(p.name || p.email)}`,
        ...(p.company ? [`ORG:${esc(p.company)}`] : []),
        ...(p.email ? [`EMAIL;TYPE=INTERNET,WORK:${esc(p.email)}`] : []),
        ...(p.phone ? [`TEL;TYPE=CELL:${p.phone}`] : []),
        ...(p.linkedin ? [`URL:${p.linkedin}`] : []),
        'END:VCARD'].map(fold).join('\r\n') + '\r\n';
};
const VCARD_LIMIT = 256 * 1024;
/** An uploaded .vcf (base64) -> its text, when it really is one contact card. */
const readUploadedVcard = (b64: any): string => {
    const raw = Buffer.from(String(b64 || '').replace(/^data:[^,]*,/, ''), 'base64');
    if (!raw.length) throw bad('Please choose a contact card file (.vcf).', 'vcard');
    if (raw.length > VCARD_LIMIT) throw bad('Please choose a contact card under 256 KB.', 'vcard');
    const text = raw.toString('utf8').replace(/^\uFEFF/, '').trim();
    if (!/^BEGIN:VCARD\r?\n/i.test(text) || !/\r?\nEND:VCARD$/i.test(text) || (text.match(/^BEGIN:VCARD/gim) || []).length !== 1 || text.includes('\0')) {
        throw bad('This file is not a contact card. Please choose a .vcf file with one contact.', 'vcard');
    }
    return `${text}\r\n`;
};

module.exports = { PRESETS, isPreset, avatarUrl, removeAvatarFile, savePhoto, contactView, applyContact, buildVcard, readUploadedVcard };
