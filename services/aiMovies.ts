export {};
// AI movies for the Favorites page (client 2026-12-17): a short film of a
// model wearing a product the shopper saved. Made on the server from the
// product's own photos:
//  1. the product alone, cut free of the person in the photo. Everything
//     after this step works from that picture only, so the real model's face
//     never ends up in a scene;
//  2. three scenes of one fictional model wearing it (OpenAI images);
//  3. the scenes as a moving 720 x 1280 film (ffmpeg): slow camera moves and
//     soft cuts. No sound.
// One movie per product, kept and shared by everyone who saved it, so the
// cost follows the catalogue and not the number of shoppers. Made ahead, as
// soon as a product is registered (makeAhead), so that it is there when
// somebody saves the product. One is made at a time, at most PER_DAY a day.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const AiMovie = require('../models/aiMovieModel');
const Product = require('../models/productModel');

// Change it to have every movie made again.
const VERSION = 1;
const UPLOADS = path.join(__dirname, '..', 'uploads');
const REMOTE_FILES = process.env.REMOTE_FILES_BASE_URL || 'https://api.innosynch.com/files';
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const PER_DAY = Math.max(0, parseInt(process.env.AI_MOVIES_PER_DAY || '', 10) || 40);
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 10 * 60 * 1000;
// A movie "being made" for longer than this was cut off by a restart.
const STUCK_MS = 20 * 60 * 1000;

const fileNameOf = (f: any) => path.basename(String(typeof f === 'string' ? f : f?.url || '').split('?')[0]);
const photosOf = (p: any): string[] => (Array.isArray(p?.images) ? p.images : []).map(fileNameOf).filter(Boolean).slice(0, 2);
const sigOf = (p: any) => crypto.createHash('sha1').update(JSON.stringify([VERSION, p.name, p.productType, p.color, photosOf(p)])).digest('hex').slice(0, 10);

const readPhoto = async (name: string): Promise<Buffer> => {
    const local = path.join(UPLOADS, name);
    let raw: Buffer;
    if (fs.existsSync(local)) {
        raw = await fs.promises.readFile(local);
    } else {
        const r = await (globalThis as any).fetch(`${REMOTE_FILES}/${encodeURIComponent(name)}`);
        if (!r.ok) throw new Error(`photo ${name}: ${r.status}`);
        raw = Buffer.from(await r.arrayBuffer());
    }
    return require('sharp')(raw).rotate().resize({ width: 1024, height: 1536, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
};

/** One picture from the given ones and a description (OpenAI image edit). */
const draw = async (images: Buffer[], prompt: string): Promise<Buffer> => {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is not set');
    const form = new FormData();
    form.append('model', IMAGE_MODEL);
    form.append('prompt', prompt);
    form.append('size', '1024x1536');
    form.append('quality', 'medium');
    form.append('output_format', 'jpeg');
    images.forEach((b, i) => form.append('image[]', new Blob([new Uint8Array(b)], { type: 'image/jpeg' }), `ref${i + 1}.jpg`));
    const r = await (globalThis as any).fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        signal: (AbortSignal as any).timeout(5 * 60 * 1000),
    });
    const j: any = await r.json().catch(() => ({}));
    const b64 = j?.data?.[0]?.b64_json;
    if (!r.ok || !b64) throw new Error(`image ${r.status}: ${String(j?.error?.message || 'no picture').slice(0, 200)}`);
    return Buffer.from(b64, 'base64');
};

/** 'women' | 'men' | '' from the product's type and name. */
const genderOf = (p: any): 'women' | 'men' | '' => {
    const text = `${p?.productType || ''} ${p?.name || ''}`.toLowerCase();
    if (/\bwom[ae]n|\bladies|\bdress\b(?! shirt| watch| shoe)|\bgown|\bblouse|\bskirt/.test(text)) return 'women';
    if (/\bm[ae]n['’]?s?\b/.test(text)) return 'men';
    return '';
};

const drawScenes = async (p: any): Promise<Buffer[]> => {
    const what = [p.color, p.name, p.productType ? `(${p.productType})` : ''].filter(Boolean).join(' ');
    const photos = await Promise.all(photosOf(p).map(readPhoto));
    if (!photos.length) throw new Error('the product has no photo');
    const alone = await draw(photos,
        `Product photo of only this item: ${what}. Show the item by itself, front view, whole, on a plain light grey background, ` +
        'as if worn by an invisible mannequin. No person, no skin, no face, no hair, no text, no logo. ' +
        'Keep its exact cut, colour, material, buttons, seams and length.');
    const who = genderOf(p) === 'men' ? 'man' : 'woman';
    const look =
        `Realistic fashion film still, upright, natural daylight, shallow depth of field. A fictional ${who} of about forty, not resembling any real or famous person, ` +
        `elegant and fully, tastefully dressed, wearing exactly the item in the first picture (${what}): same cut, colour, material and details, ` +
        'completed with simple matching clothes and shoes in quiet colours. A quiet European shopping street with stone facades, out of focus. ' +
        'No readable text, no signs, no logos, no other people in focus.';
    const first = await draw([alone], `${look} Full length, head to shoes in frame, walking towards the camera in mid-stride, a relaxed smile.`);
    const same = `${look} The same ${who}, the same clothes and the same street as in the second picture.`;
    const rest = await Promise.all([
        draw([alone, first], `${same} Three-quarter view from the side, walking past a shop window, seen from the knees up, looking ahead.`),
        draw([alone, first], `${same} Standing still, closer, the item filling most of the frame so that its material and details are clear.`),
    ]);
    return [first, ...rest];
};

const ffmpegPath = () => process.env.FFMPEG_PATH || require('ffmpeg-static');
const run = (args: string[]): Promise<void> => new Promise((resolve, reject) => {
    const child = execFile(ffmpegPath(), args, { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 }, (err: any, _out: any, stderr: any) => (
        err ? reject(new Error(`ffmpeg: ${String(stderr || err.message).slice(-300)}`)) : resolve()));
    // After everything else on the server: the app's answers never wait for it.
    try { os.setPriority(child.pid, 15); } catch { /* ended already, or not allowed */ }
});

const FPS = 30;
const SCENE_S = 4;
const FADE_S = 0.7;
// One camera move a scene: in on the walk, across, out from the detail. The
// picture is made large first, or a slow zoom moves in visible steps.
const MOVES = [
    { z: `1+0.16*on/${SCENE_S * FPS}`, x: 'iw/2-(iw/zoom/2)+6*sin(on/14)', y: '(ih-ih/zoom)*0.35+5*sin(on/7)' },
    { z: '1.14', x: `(iw-iw/zoom)*(0.1+0.8*on/${SCENE_S * FPS})`, y: '(ih-ih/zoom)*0.3+5*sin(on/8)' },
    { z: `1.18-0.16*on/${SCENE_S * FPS}`, x: 'iw/2-(iw/zoom/2)', y: '(ih-ih/zoom)*0.4' },
];

/** The scenes as a film, and its first picture as the cover. */
const film = async (scenes: Buffer[], movieFile: string, posterFile: string) => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ai-movie-'));
    try {
        const inputs: string[] = [];
        const chains: string[] = [];
        for (let i = 0; i < scenes.length; i++) {
            const f = path.join(dir, `${i}.jpg`);
            await fs.promises.writeFile(f, scenes[i]);
            inputs.push('-i', f);
            const m = MOVES[i % MOVES.length];
            chains.push(`[${i}:v]scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,setsar=1,` +
                `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${SCENE_S * FPS}:s=720x1280:fps=${FPS},format=yuv420p[s${i}]`);
        }
        let last = 's0';
        for (let i = 1; i < scenes.length; i++) {
            chains.push(`[${last}][s${i}]xfade=transition=fade:duration=${FADE_S}:offset=${(i * (SCENE_S - FADE_S)).toFixed(2)}[x${i}]`);
            last = `x${i}`;
        }
        const out = path.join(dir, 'out.mp4');
        await run(['-y', '-loglevel', 'error', ...inputs, '-filter_complex', chains.join(';'), '-map', `[${last}]`,
            '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-threads', '1', '-movflags', '+faststart', '-metadata', 'comment=AI-generated', out]);
        await fs.promises.mkdir(UPLOADS, { recursive: true });
        await require('sharp')(scenes[0]).resize(720, 1280, { fit: 'cover' }).jpeg({ quality: 84 }).toFile(posterFile);
        await fs.promises.copyFile(out, movieFile);
    } finally {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
};

const removeFiles = (doc: any) => Promise.all([doc?.file, doc?.poster].filter(Boolean).map((f: string) => fs.promises.unlink(path.join(UPLOADS, path.basename(f))).catch(() => {})));

const makeOne = async (productId: string) => {
    const p = await Product.findOne({ _id: productId, is_deleted: false }).lean();
    if (!p) { await AiMovie.deleteOne({ product_id: productId }); return; }
    const sig = sigOf(p);
    const before = await AiMovie.findOneAndUpdate({ product_id: p._id }, { $set: { status: 'making', startedAt: new Date(), error: '' }, $inc: { attempts: 1 } }).lean();
    try {
        const base = `ai-movie-${p._id}-${sig}`;
        await film(await drawScenes(p), path.join(UPLOADS, `${base}.mp4`), path.join(UPLOADS, `${base}.jpg`));
        if (before?.file && before.file !== `${base}.mp4`) await removeFiles(before);
        await AiMovie.updateOne({ product_id: p._id }, { $set: { status: 'ready', sig, file: `${base}.mp4`, poster: `${base}.jpg`, attempts: 0 } });
        console.log(`[ai-movie] ready: ${p.name}`);
    } catch (e: any) {
        console.error(`[ai-movie] ${p.name}:`, e?.message);
        await AiMovie.updateOne({ product_id: p._id }, { $set: { status: 'failed', sig, error: String(e?.message || '').slice(0, 300) } });
    }
};

// One at a time: the film takes most of a processor for a while.
const queue: string[] = [];
let working = false;
const work = async () => {
    if (working) return;
    working = true;
    try {
        while (queue.length) await makeOne(queue.shift() as string).catch((e: any) => console.error('[ai-movie]', e?.message));
    } finally { working = false; }
};

/**
 * The movies of these products, in their order: 'ready' with its files, or
 * 'making'. Missing ones are started. Products whose movie failed for good,
 * or that are over today's limit, are left out.
 */
const moviesFor = async (products: any[]): Promise<{ product: any; status: 'ready' | 'making'; file?: string; poster?: string }[]> => {
    const usable = products.filter((p: any) => photosOf(p).length);
    const docs = await AiMovie.find({ product_id: { $in: usable.map((p: any) => p._id) } }).lean();
    const byId = new Map<string, any>(docs.map((d: any) => [String(d.product_id), d]));
    const out: any[] = [];
    let started = -1;
    for (const p of usable) {
        const id = String(p._id);
        const d = byId.get(id);
        const current = d?.sig === sigOf(p);
        // An older movie still shows while the new one is made.
        const old = d?.file ? { file: d.file, poster: d.poster } : null;
        if (d?.status === 'ready' && current) { out.push({ product: p, status: 'ready', ...old }); continue; }
        const age = Date.now() - new Date(d?.startedAt || d?.updatedAt || 0).getTime();
        const waiting = queue.includes(id) || (d?.status === 'making' && age < STUCK_MS);
        const givenUp = d?.status === 'failed' && current && (d.attempts >= MAX_ATTEMPTS || age < RETRY_AFTER_MS);
        if (!waiting && !givenUp && process.env.OPENAI_API_KEY) {
            if (started < 0) started = await AiMovie.countDocuments({ startedAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } });
            if (started + queue.length < PER_DAY) {
                await AiMovie.updateOne({ product_id: p._id }, { $set: { status: 'queued' }, $setOnInsert: { attempts: 0 } }, { upsert: true });
                if (!queue.includes(id)) queue.push(id);
                work();
            }
        }
        if (old) out.push({ product: p, status: 'ready', ...old });
        else if (waiting || queue.includes(id)) out.push({ product: p, status: 'making' });
    }
    return out;
};

/** The finished movies of these products, by product id. Only looks; starts
 *  none (they are made ahead). */
const readyMovies = async (ids: any[]): Promise<Map<string, { file: string; poster: string }>> => {
    const docs = await AiMovie.find({ product_id: { $in: ids }, file: { $nin: [null, ''] } }).select('product_id file poster').lean();
    return new Map(docs.map((d: any) => [String(d.product_id), { file: d.file, poster: d.poster }]));
};

// ---- Made ahead (client 2026-12-17: "pre-generated movies should be enough
// for any user's favourites") ----
// Every few minutes the catalogue is compared with the movies there are, and
// missing ones are started: a new product, however it was registered (the
// admin site, an import), and one whose photos, name or colour changed. Only
// where AI_MOVIES_AHEAD=on is set, i.e. on the live server.
const AHEAD_EVERY_MS = 5 * 60 * 1000;
// A product still being edited is left until its edits have settled.
const SETTLED_MS = 3 * 60 * 1000;
const makeAhead = async () => {
    const products = await Product.find({ is_deleted: false }).sort({ createdAt: -1 }).select('name productType color images updatedAt').lean();
    await moviesFor(products.filter((p: any) => Date.now() - new Date(p.updatedAt || 0).getTime() > SETTLED_MS));
};
let ahead = false;
const startMakingAhead = async () => {
    if (ahead) return; // the database connected again
    if (String(process.env.AI_MOVIES_AHEAD || '').toLowerCase() !== 'on') return;
    ahead = true;
    // Cut off by the restart: made again.
    await AiMovie.updateMany({ status: 'making' }, { $set: { status: 'queued' } }).catch(() => {});
    const go = () => makeAhead().catch((e: any) => console.error('[ai-movie] ahead:', e?.message));
    go();
    setInterval(go, AHEAD_EVERY_MS);
};

/** A removed product's movie goes with it. */
const removeMovie = async (productId: any) => {
    const d = await AiMovie.findOneAndDelete({ product_id: productId }).lean();
    if (d) await removeFiles(d);
    return { deletedCount: d ? 1 : 0 };
};

module.exports = { moviesFor, readyMovies, startMakingAhead, removeMovie, genderOf, film };
