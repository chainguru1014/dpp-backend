const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs');
const { mailFrom } = require('../utils/mailer');
const mongoose = require('mongoose');
const FollowedBrand = require('../models/followedBrandModel');
const AlbumItem = require('../models/albumItemModel');
const PurchaseHistory = require('../models/purchaseHistoryModel');
const ProductReaction = require('../models/productReactionModel');

const normalizeWebsite = (url: string) => {
    const raw = String(url || '').trim();
    if (!raw) return '';
    // A brand with no website is followed by its name ("brand:<name>",
    // client 2026-12-08).
    if (/^brand:/i.test(raw)) return raw.toLowerCase();
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return withProtocol.toLowerCase();
};

const toObjectIdIfValid = (mongoose: any, value: any) => {
    if (!value) return null;
    const str = String(value);
    return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
};

const isPoolDestroyedError = (error: any) => /pool destroyed|pool is closed|connection.+closed|topology.+closed/i.test(String(error?.message || ''));

const ensureDbConnection = async () => {
    if (mongoose.connection.readyState === 1) return;
    if (!process.env.DATABASE) {
        throw new Error('Database connection string is missing');
    }
    await mongoose.connect(process.env.DATABASE);
};

const runWithDbRetry = async (runner: () => Promise<any>) => {
    try {
        await ensureDbConnection();
        return await runner();
    } catch (error: any) {
        if (!isPoolDestroyedError(error)) {
            throw error;
        }
        await ensureDbConnection();
        return await runner();
    }
};

exports.getFollowStatus = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        const website = normalizeWebsite(req.query?.brandWebsiteUrl);
        if (!userId || !website) {
            return res.status(400).json({ status: 'fail', message: 'user_id and brandWebsiteUrl are required' });
        }
        const doc = await FollowedBrand.findOne({ user_id: userId, brandWebsiteUrl: website });
        return res.status(200).json({ status: 'success', following: !!doc });
    } catch (error) {
        next(error);
    }
};

exports.followBrand = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const website = normalizeWebsite(req.body?.brandWebsiteUrl);
        if (!userId || !website) {
            return res.status(400).json({ status: 'fail', message: 'user_id and brandWebsiteUrl are required' });
        }

        const payload = {
            user_id: userId,
            brandWebsiteUrl: website,
            brandName: String(req.body?.brandName || '').trim(),
            brandDetail: String(req.body?.brandDetail || '').trim(),
            brandLogoUrl: String(req.body?.brandLogoUrl || '').trim(),
        };

        await FollowedBrand.findOneAndUpdate(
            { user_id: userId, brandWebsiteUrl: website },
            payload,
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        return res.status(200).json({ status: 'success', following: true });
    } catch (error) {
        next(error);
    }
};

exports.unfollowBrand = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const website = normalizeWebsite(req.body?.brandWebsiteUrl);
        if (!userId || !website) {
            return res.status(400).json({ status: 'fail', message: 'user_id and brandWebsiteUrl are required' });
        }
        await FollowedBrand.findOneAndDelete({ user_id: userId, brandWebsiteUrl: website });
        return res.status(200).json({ status: 'success', following: false });
    } catch (error) {
        next(error);
    }
};

exports.listFollowedBrands = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        if (!userId) {
            return res.status(400).json({ status: 'fail', message: 'user_id is required' });
        }
        const all = await runWithDbRetry(() =>
            FollowedBrand.find({ user_id: userId }).sort({ updatedAt: -1 }).lean()
        );
        // Hidden brands (Brand.hidden, e.g. the non-apparel demo brands
        // since 2026-12-08) are left out.
        const Brand = require('../models/brandModel');
        const hiddenNames = new Set((await Brand.find({ hidden: true }).select('name').lean()).map((b: any) => String(b.name || '').toLowerCase()));
        // Brands with nothing on show (all their products hidden, e.g. the
        // old demo brands) are left out too (client 2026-12-08).
        const Product = require('../models/productModel');
        const [liveNames, liveSites] = await Promise.all([
            Product.distinct('brandInfo.name', { is_deleted: { $ne: true } }),
            Product.distinct('brandInfo.websiteUrl', { is_deleted: { $ne: true } }),
        ]);
        const hostKey = (u: any) => String(u || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
        const nameSet = new Set(liveNames.map((n: any) => String(n || '').trim().toLowerCase()).filter(Boolean));
        const siteSet = new Set(liveSites.map(hostKey).filter(Boolean));
        const docs = all.filter((d: any) => {
            const name = String(d.brandName || '').trim().toLowerCase();
            if (hiddenNames.has(name)) return false;
            return nameSet.has(name) || siteSet.has(hostKey(d.brandWebsiteUrl));
        });

        // Backfill the brand logo / cover from a live product for any follow row
        // that was saved without one (older records, or a follow from a screen
        // that didn't have the brand assets to hand).
        await Promise.all(docs.map(async (d: any) => {
            if (d.brandLogoUrl && d.brandCoverUrl) return;
            const host = String(d.brandWebsiteUrl || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
            if (!host) return;
            const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const p = await Product.findOne(
                { is_deleted: { $ne: true }, 'brandInfo.websiteUrl': { $regex: escaped, $options: 'i' } },
                { brandInfo: 1 }
            ).lean();
            if (p?.brandInfo) {
                if (!d.brandLogoUrl) d.brandLogoUrl = p.brandInfo.logoUrl || '';
                d.brandCoverUrl = p.brandInfo.coverUrl || '';
                if (!d.brandDetail) d.brandDetail = p.brandInfo.detail || '';
            }
        }));

        // The brand's profile as it is now (a follow row keeps the logo the
        // brand had when it was followed): the live logo, cover and texts win.
        const { liveBrandFor } = require('../utils/brandProfile');
        await Promise.all(docs.map(async (d: any) => {
            const b = await liveBrandFor({ websiteUrl: d.brandWebsiteUrl, name: d.brandName });
            if (!b) return;
            if (b.name) d.brandName = b.name;
            if (b.logoUrl) d.brandLogoUrl = b.logoUrl;
            if (b.coverUrl) d.brandCoverUrl = b.coverUrl;
            if (b.detail) d.brandDetail = b.detail;
            if (b.tagline) d.brandTagline = b.tagline;
        }));

        return res.status(200).json({ status: 'success', data: docs });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

/**
 * GET /engagement/brand/stats?website=
 * Aggregate follower stats for one brand (matched by website URL):
 *  - followerCount: how many users follow this brand
 *  - countryCount:  how many distinct countries those users are in
 * Powers the Brand Detail page's "Customers" / "Countries" tiles.
 */
exports.getBrandStats = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const website = normalizeWebsite(req.query?.website || req.query?.brandWebsiteUrl);
        if (!website) {
            return res.status(400).json({ status: 'fail', message: 'website is required' });
        }
        const User = require('../models/userModel');
        const rows = await runWithDbRetry(() =>
            FollowedBrand.aggregate([
                { $match: { brandWebsiteUrl: website } },
                { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
                { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
                {
                    $group: {
                        _id: null,
                        followerCount: { $sum: 1 },
                        countries: { $addToSet: '$user.country' },
                    },
                },
            ])
        );
        void User;
        const agg = rows && rows[0];
        const followerCount = agg?.followerCount || 0;
        const countryCount = Array.isArray(agg?.countries)
            ? agg.countries.filter((c: any) => typeof c === 'string' && c.trim()).length
            : 0;
        return res.status(200).json({ status: 'success', followerCount, countryCount });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

/**
 * GET /engagement/brand/followers?website=
 * Lists the users following one brand (matched by website URL), most
 * recent first — powers the Brand Detail page's "Customers" tile dialog.
 * Consumer ("client") accounts identify via `nickname` only and are never
 * asked for a real name (see userModel.ts); firstName/lastName only exist
 * for legacy or agent-type accounts. Prefer nickname, fall back to a full
 * name, then `null` (rendered as a neutral placeholder by the client)
 * rather than a blank row.
 */
exports.listBrandFollowers = async (req: any, res: any, next: any) => {
    try {
        const website = normalizeWebsite(req.query?.website || req.query?.brandWebsiteUrl);
        if (!website) {
            return res.status(400).json({ status: 'fail', message: 'website is required' });
        }
        const rows = await runWithDbRetry(() =>
            FollowedBrand.aggregate([
                { $match: { brandWebsiteUrl: website } },
                { $sort: { updatedAt: -1 } },
                { $limit: 500 },
                { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
                { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
                { $project: { _id: 0, nickname: '$user.nickname', firstName: '$user.firstName', lastName: '$user.lastName', country: '$user.country' } },
            ])
        );
        const data = rows.map((r: any) => {
            const full = [r.firstName, r.lastName].filter(Boolean).join(' ').trim();
            return { name: r.nickname || full || null, country: r.country || '' };
        });
        return res.status(200).json({ status: 'success', data });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

exports.getAlbumStatus = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.query?.product_id);
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        // One heart per product, whatever item it was saved with (as removeAlbumItem).
        const doc = await AlbumItem.findOne({ user_id: userId, product_id: productId }).select('_id').lean();
        return res.status(200).json({ status: 'success', added: !!doc });
    } catch (error) {
        next(error);
    }
};

exports.addAlbumItem = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.body?.product_id);
        const tokenId = req.body?.token_id != null ? Number(req.body.token_id) : null;
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        const snapshot = req.body?.productSnapshot || {};
        await AlbumItem.findOneAndUpdate(
            { user_id: userId, product_id: productId, token_id: tokenId },
            {
                user_id: userId,
                product_id: productId,
                token_id: tokenId,
                productSnapshot: {
                    name: snapshot.name || '',
                    model: snapshot.model || '',
                    detail: snapshot.detail || '',
                    images: Array.isArray(snapshot.images) ? snapshot.images : [],
                    brandInfo: {
                        name: snapshot.brandInfo?.name || '',
                        detail: snapshot.brandInfo?.detail || '',
                        websiteUrl: snapshot.brandInfo?.websiteUrl || '',
                        logoUrl: snapshot.brandInfo?.logoUrl || ''
                    }
                }
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        return res.status(200).json({ status: 'success', added: true });
    } catch (error) {
        next(error);
    }
};

exports.removeAlbumItem = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.body?.product_id);
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        // Favorites is one heart per product: removing it removes every saved
        // item of the product, whatever code it was saved with. Removing only
        // the one with this token left the others, and the heart came back
        // filled on the next load (iPhone, 2026-12-11).
        await AlbumItem.deleteMany({ user_id: userId, product_id: productId });
        return res.status(200).json({ status: 'success', added: false });
    } catch (error) {
        next(error);
    }
};

exports.listAlbumItems = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        if (!userId) {
            return res.status(400).json({ status: 'fail', message: 'user_id is required' });
        }
        // Newest save first. Each row also carries the live product's price /
        // name / images / brand so the Product Album can show and filter them.
        const docs = await runWithDbRetry(() => AlbumItem.find({ user_id: userId }).sort({ createdAt: -1 }).lean());
        const Product = require('../models/productModel');
        const ids = Array.from(new Set(docs.map((d: any) => String(d.product_id))));
        const products = ids.length
            ? await Product.find({ _id: { $in: ids }, is_deleted: { $ne: true } }, { name: 1, model: 1, images: 1, brandInfo: 1, price: 1, currency: 1, purchaseUrl: 1 }).lean()
            : [];
        const byId = new Map(products.map((p: any) => [String(p._id), p]));
        // Hidden products (is_deleted) are left out (2026-12-08).
        const data = docs.map((d: any) => ({ ...d, product: byId.get(String(d.product_id)) || null })).filter((d: any) => d.product);
        return res.status(200).json({ status: 'success', data });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

exports.addPurchaseHistory = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.body?.product_id);
        const tokenId = req.body?.token_id != null ? Number(req.body.token_id) : null;
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        const snapshot = req.body?.productSnapshot || {};
        await PurchaseHistory.findOneAndUpdate(
            { user_id: userId, product_id: productId, token_id: tokenId },
            {
                user_id: userId,
                product_id: productId,
                token_id: tokenId,
                productSnapshot: {
                    name: snapshot.name || '',
                    model: snapshot.model || '',
                    detail: snapshot.detail || '',
                    images: Array.isArray(snapshot.images) ? snapshot.images : [],
                    brandInfo: {
                        name: snapshot.brandInfo?.name || '',
                        detail: snapshot.brandInfo?.detail || '',
                        websiteUrl: snapshot.brandInfo?.websiteUrl || '',
                        logoUrl: snapshot.brandInfo?.logoUrl || ''
                    }
                }
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        return res.status(200).json({ status: 'success' });
    } catch (error) {
        next(error);
    }
};

exports.listPurchaseHistory = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        if (!userId) {
            return res.status(400).json({ status: 'fail', message: 'user_id is required' });
        }
        const docs = await runWithDbRetry(() => PurchaseHistory.find({ user_id: userId }).sort({ updatedAt: -1 }));
        return res.status(200).json({ status: 'success', data: docs });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

exports.setProductReaction = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.body?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.body?.product_id);
        const tokenId = req.body?.token_id != null && req.body?.token_id !== '' ? Number(req.body.token_id) : null;
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        if (tokenId == null || !Number.isFinite(tokenId)) {
            return res.status(400).json({ status: 'fail', message: 'token_id is required' });
        }
        const reaction = req.body?.reaction;
        if (reaction == null || reaction === '') {
            await ProductReaction.deleteOne({ user_id: userId, product_id: productId, token_id: tokenId });
            return res.status(200).json({ status: 'success', reaction: null });
        }
        const r = String(reaction).toLowerCase();
        if (!['like', 'dislike', 'buy'].includes(r)) {
            return res.status(400).json({ status: 'fail', message: 'reaction must be like, dislike, buy, or empty to clear' });
        }
        await ProductReaction.findOneAndUpdate(
            { user_id: userId, product_id: productId, token_id: tokenId },
            { user_id: userId, product_id: productId, token_id: tokenId, reaction: r },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        return res.status(200).json({ status: 'success', reaction: r });
    } catch (error) {
        next(error);
    }
};

exports.getProductReaction = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        const productId = toObjectIdIfValid(mongoose, req.query?.product_id);
        const tokenId = req.query?.token_id != null && req.query?.token_id !== '' ? Number(req.query.token_id) : null;
        if (!userId || !productId || tokenId == null || !Number.isFinite(tokenId)) {
            return res.status(400).json({ status: 'fail', message: 'user_id, product_id and token_id are required' });
        }
        const doc = await ProductReaction.findOne({ user_id: userId, product_id: productId, token_id: tokenId }).lean();
        return res.status(200).json({ status: 'success', reaction: doc?.reaction || null });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /engagement/product-reactions?user_id=&reaction=like
 * `reaction` is optional (any of like/dislike/buy) -- omit for all of a
 * user's reactions. When present, each row also carries a `product` snapshot
 * (name/model/images/brandInfo) via a single batched Product lookup, so
 * callers like History's "Liked" tab don't need N follow-up requests.
 */
exports.listProductReactions = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        const userId = toObjectIdIfValid(mongoose, req.query?.user_id);
        if (!userId) {
            return res.status(400).json({ status: 'fail', message: 'user_id is required' });
        }
        const reaction = req.query?.reaction ? String(req.query.reaction) : null;
        const query: any = { user_id: userId };
        if (reaction) {
            if (!['like', 'dislike', 'buy'].includes(reaction)) {
                return res.status(400).json({ status: 'fail', message: 'reaction must be like, dislike, or buy' });
            }
            query.reaction = reaction;
        }
        const docs = await runWithDbRetry(() => ProductReaction.find(query).sort({ updatedAt: -1 }).lean());

        const Product = require('../models/productModel');
        const productIds = Array.from(new Set(docs.map((d: any) => String(d.product_id)).filter(Boolean)));
        const products = productIds.length
            ? await Product.find(
                { _id: { $in: productIds } },
                { name: 1, model: 1, images: 1, brandInfo: 1, pmc_code: 1, token_id: 1 }
            ).lean()
            : [];
        const productById = new Map(products.map((p: any) => [String(p._id), p]));
        const data = docs.map((d: any) => ({ ...d, product: productById.get(String(d.product_id)) || null }));

        return res.status(200).json({ status: 'success', data });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};

exports.sendBrandOrProductEmail = async (req: any, res: any, next: any) => {
    try {
        const toEmail = String(req.body?.toEmail || '').trim();
        const subject = String(req.body?.subject || 'Brand information').trim();
        const rawContent = String(req.body?.content || '').trim();
        // Signed in only (routes): the email ends with who sent it (client 2026-12-16).
        const { senderOf, senderLine } = require('../utils/emailSender');
        const sender = await senderOf(req);
        const signOff = senderLine(sender, req.body?.senderLabel);
        const content = rawContent && signOff ? `${rawContent}\n\n${signOff}` : rawContent;
        const html = req.body?.html ? String(req.body.html) : '';
        const attachmentDataUrl = req.body?.attachmentDataUrl ? String(req.body.attachmentDataUrl) : '';
        // Only a bare upload file name (no paths) is accepted.
        // `imageFiles` (up to 3, in order, e.g. a brand's logo then its cover,
        // client 2026-12-06) or the older single `imageFile`; `imageWidths`
        // sets each one's width in px (280 by default).
        const okName = (v: any) => {
            const n = String(v || '').trim();
            return /^[\w.-]+\.(jpe?g|png|webp)$/i.test(n) && !n.startsWith('.') ? n : '';
        };
        const imageFiles: string[] = (Array.isArray(req.body?.imageFiles) ? req.body.imageFiles : [req.body?.imageFile])
            .map(okName).filter(Boolean).slice(0, 3);
        const imageWidths: any[] = Array.isArray(req.body?.imageWidths) ? req.body.imageWidths : [];
        const imageFile = imageFiles[0] || '';
        if (!toEmail || !content) {
            return res.status(400).json({ status: 'fail', message: 'toEmail and content are required' });
        }

        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST || 'smtp.gmail.com',
            port: Number(process.env.SMTP_PORT || 587),
            secure: false,
            auth: process.env.SMTP_USER && process.env.SMTP_PASS
                ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
                : undefined
        });

        const mail: any = {
            // The same sender name as every other email (the company name).
            from: mailFrom(),
            to: toEmail,
            subject,
            text: content,
            // Replies go to the person who shared it.
            ...(sender.email ? { replyTo: sender.email } : {})
        };

        // Optional inline QR image (data URL). Embed via CID so it renders in-body.
        const match = attachmentDataUrl.match(/^data:(.+);base64,(.+)$/);
        if (match) {
            const buffer = Buffer.from(match[2], 'base64');
            mail.attachments = [{
                filename: 'transfer-qr.png',
                content: buffer,
                cid: 'transferqr'
            }];
            mail.html = html
                ? `${html}<br/><img src="cid:transferqr" alt="QR code" style="width:240px;height:240px"/>`
                : `<pre style="font-family:inherit">${content}</pre><br/><img src="cid:transferqr" alt="QR code" style="width:240px;height:240px"/>`;
        } else if (imageFile) {
            // A product's photo (one of our own uploads, by file name only):
            // attached inline so mail apps show it without "load images".
            // The HTML is built here from the plain text — the request body
            // is XSS-escaped, so client HTML would arrive as visible tags.
            const esc = (v: string) => v.replace(/&(?!(?:amp|lt|gt|quot|#\d+);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const para = (v: string) => `<p style="margin:0 0 14px">${esc(v).split('\n').join('<br/>')}</p>`;
            const shown = imageFiles
                .map((name, i) => ({ name, file: path.join(__dirname, '..', 'uploads', name), i }))
                .filter((x) => fs.existsSync(x.file));
            const img = shown.map((x, k) => {
                const w = Math.max(60, Math.min(560, Number.parseInt(String(imageWidths[x.i] ?? 280), 10) || 280));
                const cid = k === 0 ? 'productimage' : `productimage${k + 1}`;
                return `<p style="margin:0 0 14px"><img src="cid:${cid}" alt="" width="${w}" style="width:${w}px;max-width:100%;height:auto;border-radius:12px;display:block"/></p>`;
            }).join('');
            if (shown.length) mail.attachments = shown.map((x, k) => ({ filename: x.name, path: x.file, cid: k === 0 ? 'productimage' : `productimage${k + 1}` }));
            // The text in paragraphs (split at blank lines), the photo after
            // the first `imageAt` of them (product: under the sender's note;
            // brand: under the brand's details, above the note).
            const parts = content.split(/\n{2,}/);
            const at = Math.max(0, Math.min(parts.length, Number.parseInt(String(req.body?.imageAt ?? 0), 10) || 0));
            const body = [...parts.slice(0, at).map(para), img, ...parts.slice(at).map(para)].join('');
            mail.html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1d2733">${body}</div>`;
        } else if (html) {
            const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            mail.html = signOff ? `${html}<p style="margin:14px 0 0">${esc(signOff)}</p>` : html;
        }

        await transporter.sendMail(mail);

        return res.status(200).json({ status: 'success' });
    } catch (error: any) {
        return res.status(500).json({
            status: 'fail',
            message: error?.message || 'Failed to send email'
        });
    }
};

// ---------------------------------------------------------------------------
// Cart (consumer Add to Cart). Unlike the older engagement endpoints above,
// these take the user from the bearer token (`protect`), never from a
// client-supplied user_id.
// ---------------------------------------------------------------------------
const CartItem = require('../models/cartItemModel');
// The new count to the person's open sockets (the bar's cart number), after
// the reply: never slows or breaks the add / remove itself.
const pushCartCountSoon = (userId: any) => {
    setImmediate(() => { require('./notificationController').pushCartCount(userId).catch(() => {}); });
};

const cartKey = (req: any, source: any) => {
    const mongoose = require('mongoose');
    const userId = req.user?.actorKind === 'User' ? toObjectIdIfValid(mongoose, req.user.id) : null;
    const productId = toObjectIdIfValid(mongoose, source?.product_id);
    const tokenId = source?.token_id != null && source?.token_id !== '' ? Number(source.token_id) : null;
    return { userId, productId, tokenId: Number.isFinite(tokenId) ? tokenId : null };
};

// GET /engagement/cart/status?product_id=&token_id=
exports.getCartStatus = async (req: any, res: any, next: any) => {
    try {
        const { userId, productId } = cartKey(req, req.query);
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'product_id is required' });
        }
        // The cart shows one line per product: in it with any item number
        // counts (client 2026-12-17).
        const doc = await CartItem.findOne({ user_id: userId, product_id: productId }).select('_id').lean();
        return res.status(200).json({ status: 'success', added: !!doc });
    } catch (error) {
        next(error);
    }
};

// POST /engagement/cart { product_id, token_id }
exports.addCartItem = async (req: any, res: any, next: any) => {
    try {
        const { userId, productId, tokenId } = cartKey(req, req.body);
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'product_id is required' });
        }
        await CartItem.findOneAndUpdate(
            { user_id: userId, product_id: productId, token_id: tokenId },
            { user_id: userId, product_id: productId, token_id: tokenId },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        pushCartCountSoon(userId);
        return res.status(200).json({ status: 'success', added: true });
    } catch (error) {
        next(error);
    }
};

// DELETE /engagement/cart { product_id, token_id }
exports.removeCartItem = async (req: any, res: any, next: any) => {
    try {
        const { userId, productId } = cartKey(req, req.body);
        if (!userId || !productId) {
            return res.status(400).json({ status: 'fail', message: 'product_id is required' });
        }
        // The whole line, as it is shown (see getCartStatus).
        await CartItem.deleteMany({ user_id: userId, product_id: productId });
        pushCartCountSoon(userId);
        return res.status(200).json({ status: 'success', added: false });
    } catch (error) {
        next(error);
    }
};

// GET /engagement/cart — the signed-in user's cart, newest first, each row
// carrying the live product (name/images/brand/price/purchaseUrl), and its
// services (circularity), so the cart can offer Rent (client 2026-12-20).
exports.listCartItems = async (req: any, res: any, next: any) => {
    try {
        const { userId } = cartKey(req, {});
        if (!userId) {
            return res.status(400).json({ status: 'fail', message: 'Only user accounts have a cart' });
        }
        const docs = await runWithDbRetry(() => CartItem.find({ user_id: userId }).sort({ updatedAt: -1 }).lean());
        const Product = require('../models/productModel');
        const ids = Array.from(new Set(docs.map((d: any) => String(d.product_id))));
        const products = ids.length
            ? await Product.find(
                { _id: { $in: ids }, is_deleted: { $ne: true } },
                { name: 1, model: 1, images: 1, videos: 1, brandInfo: 1, token_id: 1, price: 1, currency: 1, purchaseUrl: 1, circularity: 1, disposal: 1 }
            ).lean()
            : [];
        const byId = new Map(products.map((p: any) => [String(p._id), p]));
        const data = docs
            .map((d: any) => ({ ...d, product: byId.get(String(d.product_id)) || null }))
            .filter((d: any) => d.product);
        return res.status(200).json({ status: 'success', data });
    } catch (error) {
        if (isPoolDestroyedError(error)) {
            return res.status(503).json({ status: 'error', message: 'Database connection is temporarily unavailable. Please try again.' });
        }
        next(error);
    }
};


// How many shoppers saved each product in Favorites: { [productId]: count },
// plus the total. Used by the admin product cards and dashboard.
exports.albumCounts = async (req: any, res: any, next: any) => {
    try {
        const rows = await AlbumItem.aggregate([
            { $group: { _id: { p: '$product_id', u: '$user_id' } } },
            { $group: { _id: '$_id.p', count: { $sum: 1 } } },
        ]);
        const data: any = {};
        let total = 0;
        rows.forEach((r: any) => { data[String(r._id)] = r.count; total += r.count; });
        res.status(200).json({ status: 'success', data, total });
    } catch (error) {
        next(error);
    }
};
