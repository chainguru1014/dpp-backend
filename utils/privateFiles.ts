// Private files (staff photos and contact cards, client 2026-12-24): kept
// outside uploads/, so no public address leads to them. They open only with
// a signed link this API gives to a signed-in, permitted person, and the
// link stops working after a short time.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PRIVATE_DIR = process.env.PRIVATE_FILES_DIR || path.join(process.cwd(), 'private-files');

// The API's own public address (for links the browser and the app open).
const API_BASE = String(process.env.PUBLIC_API_URL || (process.env.REMOTE_FILES_BASE_URL || 'https://api.innosynch.com/files').replace(/\/files\/?$/, '')).replace(/\/+$/, '');

const PHOTO_HOURS = 24;
const CARD_MINUTES = 5;

const safeName = (v: any) => (/^[\w-]+(\.[\w-]+)+$/.test(String(v || '')) ? String(v) : '');

const signature = (what: string, expires: number) => {
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required');
    return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`private:${what}:${expires}`).digest('hex');
};
const isSigned = (what: string, expires: any, given: any) => {
    const e = Number(expires);
    if (!Number.isInteger(e) || e < Date.now() / 1000) return false;
    const want = Buffer.from(signature(what, e));
    const got = Buffer.from(String(given || ''));
    return want.length === got.length && crypto.timingSafeEqual(want, got);
};
const signedLink = (route: string, what: string, seconds: number, step = 1) => {
    // `step`: links made in the same step are the same, so a picture is cached.
    const e = Math.ceil((Date.now() / 1000 + seconds) / step) * step;
    return { url: `${API_BASE}${route}?e=${e}&s=${signature(what, e)}`, expires: e };
};

const savePrivate = async (data: Buffer | string, extension: string): Promise<string> => {
    await fs.promises.mkdir(PRIVATE_DIR, { recursive: true, mode: 0o700 });
    const name = `${crypto.randomBytes(20).toString('hex')}.${extension}`;
    await fs.promises.writeFile(path.join(PRIVATE_DIR, name), data, { mode: 0o600 });
    return name;
};
const readPrivate = (name: any): Promise<Buffer> => {
    const safe = safeName(name);
    if (!safe) return Promise.reject(new Error('Not a private file name'));
    return fs.promises.readFile(path.join(PRIVATE_DIR, safe));
};
const removePrivate = async (name: any) => {
    const safe = safeName(name);
    if (safe) await fs.promises.unlink(path.join(PRIVATE_DIR, safe)).catch(() => {});
};

const photoLink = (name: string) => signedLink(`/private-file/${name}`, `file:${name}`, PHOTO_HOURS * 3600, 3600).url;
const cardLink = (kind: string, id: string) => signedLink(`/auth/vcard/${kind}/${id}`, `vcard:${kind}:${id}`, CARD_MINUTES * 60);

// GET /private-file/:name?e=&s=
const servePrivatePhoto = async (req: any, res: any) => {
    const name = safeName(req.params.name);
    if (!name || !/\.jpg$/.test(name) || !isSigned(`file:${name}`, req.query.e, req.query.s)) {
        return res.status(403).json({ status: 'fail', message: 'This link is no longer valid. Please open the page again.' });
    }
    try {
        const data = await readPrivate(name);
        res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' });
        return res.send(data);
    } catch (e) {
        return res.status(404).json({ status: 'fail', message: 'This picture could not be found.' });
    }
};

module.exports = { API_BASE, savePrivate, readPrivate, removePrivate, photoLink, cardLink, isSigned, servePrivatePhoto };
