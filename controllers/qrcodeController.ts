const QRcode = require('../models/qrcodeModel');
const ProductIdentifier = require('../models/productIdentifierModel');
const SecurityQRCode = require('../models/securityQRCodeModel');
const Serials = require('../models/serialModal')
const Product = require('../models/productModel');
const Company = require('../models/companyModel');
const Brand = require('../models/brandModel');
const ScanRecord = require('../models/scanRecordModel');
const User = require('../models/userModel');
const ProductReaction = require('../models/productReactionModel');
const PMC = require('../models/pmcModel');
const { createNotification } = require('./notificationController');
const base = require('./baseController');
const APIFeatures = require('../utils/apiFeatures');
const { encrypt, decrypt } = require('../utils/helper');
const { getOwnedProductIds } = require('../utils/ownership');
const qrcode = require('qrcode');
const mongoose = require('mongoose');
const { buildPublicProductUrl, buildDigitalLinkUrl, extractProductFromQrUrl } = require('../utils/publicUrl');
const { parseGs1 } = require('../utils/gs1');
const { normalizeProductMedia } = require('../utils/productMedia');
const { resolvePmc, findRegisteredProduct, lookupProductForIdentifier } = require('../services/pmcService');
const { geolocateIp, reverseGeocode } = require('../utils/geoLocate');

// Resolve an optional owner scope (owner_kind + owner_id) from a request into a
// scan filter. A Company sees scans of the products it owns; a normal DPP
// user sees every scan they made themselves, whether or not they own the
// product (`ids` is still their owned products, for product counts).
// Returns null when no owner scope is requested.
const resolveOwnerProductMatch = async (req: any) => {
    const ownerKind = req.query?.owner_kind === 'User' ? 'User' : req.query?.owner_kind === 'Company' ? 'Company' : null;
    const ownerId = req.query?.owner_id;
    if (!ownerKind || !ownerId || !mongoose.Types.ObjectId.isValid(String(ownerId))) return null;
    const ownerObjId = new mongoose.Types.ObjectId(String(ownerId));
    const ids = await getOwnedProductIds(ownerKind, ownerObjId);
    if (ownerKind === 'User') {
        return { kind: 'User', ids, filter: { user_id: ownerObjId } };
    }
    return { kind: 'Company', ids, filter: { product_id: { $in: ids } } };
};

const divcount = 20000;

// Which of our items a scanned value names: our own /product/:id/:n link, or
// a GS1 Digital Link (/01/<GTIN>/21/<serial>) whose GTIN belongs to one of
// our products and whose serial is that product's item number. Returns
// { productId, qrcodeId } or null (e.g. another company's GS1 link, which
// the registered-identifier lookup handles instead).
const resolveItemFromScan = async (value: string) => {
    const direct = extractProductFromQrUrl(value);
    if (direct) return direct;
    const gs1 = parseGs1(value);
    if (!gs1?.gtin || !/^\d+$/.test(String(gs1.serial || ''))) return null;
    const product = await Product.findOne({ gtin: gs1.gtin, is_deleted: { $ne: true } }).select('_id').lean();
    if (!product) return null;
    return { productId: String(product._id), qrcodeId: Number(gs1.serial) };
};

const getPublicProductPayload = async (productId: any, qrcodeId: any) => {
    const numericQrId = Number(qrcodeId);
    if (!Number.isFinite(numericQrId)) {
        return null;
    }

    // Not populated here on purpose: QRcode.company_id declares `ref:
    // 'Company'`, but company accounts are actually created as Users with
    // role 'company' — only a handful of legacy seed accounts (admin/Zara/
    // admin1) exist in the separate Company collection at all. Populating
    // against the wrong collection silently resolves to null for every other
    // company, which previously made resolvePmc() below reject with
    // "company_id required" (caught, logged, and pmc_code silently stayed
    // null) even though a PMC already existed. Keep the raw id for PMC
    // resolution regardless, and look up display fields from whichever
    // collection actually has them.
    //
    // Every scan of a product QR waits for this, so the independent lookups
    // run side by side (two rounds instead of up to eight queries one after
    // another). The result is the same as before.
    const [qrcodeData, product, serials] = await Promise.all([
        QRcode.findOne({ product_id: productId, qrcode_id: numericQrId }),
        Product.findById(productId),
        Serials.find({ product_id: productId, qrcode_id: numericQrId }),
    ]);
    if (!qrcodeData || !product) {
        return null;
    }
    const rawCompanyId = qrcodeData.company_id;
    const normalizedProduct = normalizeProductMedia(product?._doc || {});
    const scannedQRCode = buildPublicProductUrl(productId, numericQrId);

    const companyLookup = rawCompanyId
        ? Company.findById(rawCompanyId).then((c: any) => c || User.findById(rawCompanyId))
        : Promise.resolve(null);

    // The brand's tagline lives on its Brand row (not copied onto products):
    // matched by the product's brand name within its company, falling back
    // to the company's own short tagline.
    const brandKey = String(normalizedProduct.brandInfo?.name || '').trim().toLowerCase();
    const brandCompanyId = product.company_id || rawCompanyId;
    const brandTaglineLookup = normalizedProduct.brandInfo && brandKey && brandCompanyId
        ? (async () => {
            try {
                const brandDoc = (await Brand.findOne({ company_id: brandCompanyId, nameKey: brandKey }).select('tagline').lean())
                    || (await Brand.findOne({ company_id: brandCompanyId }).sort({ createdAt: 1, _id: 1 }).select('tagline').lean());
                return String(brandDoc?.tagline || '').trim();
            } catch (error) {
                console.error('Brand tagline lookup failed:', error);
                return '';
            }
        })()
        : Promise.resolve('');

    // Every scanned item should resolve to a PMC. Items minted before the PMC
    // feature existed won't have one yet, so resolvePmc() lazily creates it
    // here (find-or-create is idempotent — later scans just return the same one).
    const pmcLookup = resolvePmc({
        product_id: productId,
        company_id: rawCompanyId,
        qrcode_id: numericQrId,
        source_type: 'qr',
        raw_value: scannedQRCode
    }).then((pmc: any) => pmc?.pmc_code || null).catch((error: any) => {
        console.error('PMC resolution failed for scan:', error);
        return null;
    });

    // The brand's product page design, sent with the product so the page is
    // drawn in it at once (the app used to ask for it only after the product
    // arrived: one more round trip, and the standard look flashed first).
    // Same lookup as GET /company/:id/dpp-theme?brand=<name>.
    const brandThemeLookup = brandCompanyId
        ? require('./brandController').themeForBrand(brandCompanyId, normalizedProduct.brandInfo?.name).catch(() => null)
        : Promise.resolve(null);

    const [companyDoc, brandTagline, qrcodeImage, pmc_code, brandTheme] = await Promise.all([
        companyLookup,
        brandTaglineLookup,
        qrcode.toDataURL(scannedQRCode),
        pmcLookup,
        brandThemeLookup,
    ]);

    if (normalizedProduct.brandInfo) {
        const tagline = brandTagline || String(companyDoc?.title || '').trim();
        normalizedProduct.brandInfo = { ...(normalizedProduct.brandInfo?.toObject?.() || normalizedProduct.brandInfo), tagline };
    }

    return {
        token_id: numericQrId,
        location: companyDoc?.location || '',
        ...normalizedProduct,
        ownerInfo: companyDoc ? {
            name: companyDoc?.name || '',
            email: companyDoc?.email || '',
            phoneNumber: companyDoc?.phoneNumber || '',
            address: companyDoc?.location || ''
        } : null,
        qrcode_img: qrcodeImage,
        serialInfos: serials,
        scannedQRCode,
        pmc_code,
        brandTheme,
        // 'blocked' = the brand marked this label as a suspected copy.
        item_status: qrcodeData.blocked ? 'blocked' : 'ok'
    };
};


exports.getAllQRcodes = base.getAll(QRcode);
exports.getQRcode = base.getOne(QRcode);

// Don't update password on this 
exports.updateQRcode = base.updateOne(QRcode);
exports.deleteQRcode = base.deleteOne(QRcode);
exports.addQRcode = base.createOne(QRcode);

// Computes the [start, end] qrcode_id range the requested page/from-to
// selection maps to — same math this endpoint always used, just extracted so
// it can be shared with the existence check below.
const resolveQrcodeIdRange = (req: any, totalMintedAmount: number): [number, number] | null => {
    if (req.body.page == 0) {
        return [Math.max(1, Number(req.body.from)), Math.min(totalMintedAmount, Number(req.body.to))];
    }
    if (req.body.page > 0) {
        const lastPage = Math.ceil(totalMintedAmount / 100);
        if (req.body.page > lastPage) return null;
        const start = (req.body.page - 1) * 100 + 1;
        const end = req.body.page == lastPage && totalMintedAmount % 100
            ? (req.body.page - 1) * 100 + (totalMintedAmount % 100)
            : req.body.page * 100;
        return [start, end];
    }
    return null;
};

// Returns { qrcode_id, url } per item, one per line/print target within the
// requested range that actually still has a QRcode document — NOT a blind
// 1..total_minted_amount loop. A deleted item (see deleteQrcode below) simply
// stops appearing here instead of reappearing as an unscannable phantom URL.
exports.getQRcodesWithProductId = async(req: any, res: any, next: any) => {
    try {
        const product = await Product.findById(req.body.product_id);
        const range = product ? resolveQrcodeIdRange(req, product.total_minted_amount) : null;

        let data: any[] = [];
        if (range) {
            const [start, end] = range;
            const existing = await QRcode.find({
                product_id: req.body.product_id,
                qrcode_id: { $gte: start, $lte: end }
            }).sort({ qrcode_id: 1 });
            data = existing.map((doc: any) => ({
                qrcode_id: doc.qrcode_id,
                // Printed as a GS1 Digital Link when the product asks for it.
                url: product.gs1DigitalLink && product.gtin
                    ? buildDigitalLinkUrl(product.gtin, doc.qrcode_id)
                    : buildPublicProductUrl(product._id, doc.qrcode_id)
            }));
        }

        res.status(200).json({
            status: 'success',
            data
        });

    } catch (error) {
        next(error);
    }

};

// Deletes one specific minted QR code (and its Serial row) — e.g. the admin
// voiding a misprinted/damaged code. Deliberately does NOT touch
// total_minted_amount: the surrounding ids stay put (no renumbering), the
// deleted id simply stops appearing in getQRcodesWithProductId above and
// 404s on scan (getPublicProductPayload already checks QRcode existence).
// PMC/PmcIdentifier rows are left alone, same as product-identifier delete.
exports.deleteQrcode = async (req: any, res: any, next: any) => {
    try {
        const { productId, qrcodeId } = req.params;
        const numericQrId = Number(qrcodeId);
        if (!mongoose.Types.ObjectId.isValid(String(productId)) || !Number.isFinite(numericQrId)) {
            return res.status(400).json({ status: 'fail', message: 'Invalid productId/qrcodeId' });
        }

        const doc = await QRcode.findOneAndDelete({ product_id: productId, qrcode_id: numericQrId });
        if (!doc) {
            return res.status(404).json({ status: 'fail', message: 'QR code not found' });
        }
        await Serials.deleteMany({ product_id: productId, qrcode_id: numericQrId });

        res.status(200).json({ status: 'success', data: null });
    } catch (error) {
        next(error);
    }
};

exports.decrypt = async (req: any, res: any, next: any) => { 
    try {
        if (!req.body || !req.body.encryptData) {
            return res.status(400).json({
                status: 'fail',
                message: 'encryptData is required'
            });
        }

        // (Scanned payloads are not logged: they identify items and people.)
        const rawValue = String(req.body.encryptData || '').trim();

        // Backward-compatible support:
        // If URL-format QR value is sent to /decrypt, resolve it as product QR URL.
        const parsedFromUrl = await resolveItemFromScan(rawValue);
        if (parsedFromUrl) {
            const payload = await getPublicProductPayload(parsedFromUrl.productId, parsedFromUrl.qrcodeId);
            if (!payload) {
                return res.status(404).json({
                    status: 'fail',
                    message: 'Product not found'
                });
            }

            return res.status(200).json({
                status: 'success',
                data: payload,
                type: 'Product'
            });
        }

        // Opt-in (identifierFallback: true, sent by app versions from
        // 2026-11-21): a value that is not one of our encrypted codes — a GS1
        // Digital Link or another company's code — is looked up in the
        // admin-registered identifiers right here, the same as pmc/lookup.
        // Saves the app a second round trip (~0.35-1 s from Japan). Without
        // the flag this endpoint behaves exactly as before.
        const identifierFallback = req.body?.identifierFallback === true;
        const identifierLookup = async () => {
            const raw = String(req.body?.rawValue || rawValue).trim();
            // The untouched scanned value: the app's encrypted-value clean-up
            // (- -> +, _ -> /) can garble a URL, so our own item URL / GS1
            // link is checked again on the original.
            const ownItem = raw !== rawValue ? await resolveItemFromScan(raw) : null;
            if (ownItem) {
                const payload = await getPublicProductPayload(ownItem.productId, ownItem.qrcodeId);
                if (payload) return res.status(200).json({ status: 'success', data: payload, type: 'Product' });
            }
            const found = await findRegisteredProduct('gs1dl', raw);
            if (found && !found.missingProduct) {
                return res.status(200).json({ status: 'success', data: found.data, type: 'Product', resolvedAs: 'gs1dl' });
            }
            return res.status(404).json({
                status: 'fail',
                message: found?.missingProduct ? 'Registered product no longer exists' : 'This identifier has not been registered to a product yet',
                identifierLookupTried: true
            });
        };

        let data: any;
        try {
            data = JSON.parse(decrypt(rawValue));
        } catch (decryptError) {
            if (identifierFallback) return identifierLookup();
            throw decryptError;
        }

        if(data.product_id) {
            // Reuse the same resolver the URL-format flow uses (getPublicProductPayload)
            // so both scan formats agree on shape and both resolve/attach a PMC.
            const payload = await getPublicProductPayload(data.product_id, data.token_id);
            if (!payload) {
                return res.status(404).json({
                    status: 'fail',
                    message: 'Product not found'
                });
            }

            res.status(200).json({
                status: 'success',
                data: payload,
                type: 'Product'
            });
        } else if (data.user_id) {
            const company = await Company.findById(data.user_id);
            if (!company) {
                return res.status(404).json({
                    status: 'fail',
                    message: 'Company not found'
                });
            }
            company.privateKey = undefined;
            company.password = undefined;
            const qrcodeImage = await qrcode.toDataURL('https://4dveritaspublic.com?qrcode=' + req.body.encryptData);
            
            const resData = {
                token_id: data.token_id,
                ...company._doc,
                qrcode_img: qrcodeImage
            };
            
            res.status(200).json({
                status: 'success',
                data: resData,
                type: 'User'
            });
        } else {
            if (identifierFallback) return identifierLookup();
            return res.status(400).json({
                status: 'fail',
                message: 'Invalid decrypted payload'
            });
        }
    } catch (error: any) {
        const rawMessage = String(error?.message || '');
        if (/pool destroyed|pool is closed|connection.+closed|topology.+closed/i.test(rawMessage)) {
            return res.status(503).json({
                status: 'error',
                message: 'Database connection is temporarily unavailable. Please try again.'
            });
        }
        next(error);
    }
};

exports.recordScan = async (req: any, res: any, next: any) => {
    try {
        const { product_id, token_id, pmc_code: pmcCodeFromClient, identifier_type, encryptData, user_id, source, location, security_verified, security_qrcode_id } = req.body || {};
        const sourceNorm = String(source || 'scan').toLowerCase() === 'visit' ? 'visit' : 'scan';
        const IDENTIFIER_TYPES = ['qr', 'barcode', 'nfc', 'rfid', 'gs1dl'];
        const identifierTypeNorm = IDENTIFIER_TYPES.includes(identifier_type) ? identifier_type : 'qr';

        // token_id is only present for items minted through this platform —
        // barcode/NFC/RFID/GS1-DL resolved scans have no per-unit qrcode_id and
        // instead carry whatever pmc_code the client already resolved via
        // pmc/lookup.
        if (!product_id || !encryptData) {
            return res.status(400).json({
                status: 'fail',
                message: 'product_id and encryptData are required'
            });
        }

        // Capture requester IP (respect proxy headers).
        const ip = String(
            (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
            req.socket?.remoteAddress ||
            req.ip ||
            ''
        );

        let loc: any = location && typeof location === 'object' ? {
            country: location.country || '',
            region: location.region || '',
            city: location.city || '',
            latitude: location.latitude != null ? Number(location.latitude) : null,
            longitude: location.longitude != null ? Number(location.longitude) : null,
            source: location.source || (location.latitude != null ? 'gps' : '')
        } : undefined;

        // Country/city the client didn't send are filled in server-side
        // (reverse-geocode GPS coords if present, otherwise geolocate the IP)
        // right after the answer, so a scan never waits for those outside
        // services (up to 3 s each) — see fillLocation below (2026-12-11).
        const fillLocation = async (recordId: any) => {
            try {
                let filled: any = loc;
                if (filled && filled.latitude != null && filled.longitude != null) {
                    const place = await reverseGeocode(filled.latitude, filled.longitude);
                    if (place) filled = { ...filled, ...place };
                }
                if (!filled?.country) {
                    const byIp = await geolocateIp(ip);
                    if (byIp) filled = filled && filled.latitude != null ? { ...byIp, latitude: filled.latitude, longitude: filled.longitude, source: filled.source } : byIp;
                }
                if (filled && filled !== loc) await ScanRecord.updateOne({ _id: recordId }, { $set: { location: filled } });
            } catch (e) {
                console.error('recordScan location fill failed:', e);
            }
        };

        // Best-effort: stamp the scan with its PMC so analytics/AI tooling can
        // key off one canonical code instead of qrcode_id. Never blocks recording
        // the scan itself if PMC resolution fails for any reason.
        let pmc_code = '';
        try {
            if (token_id != null) {
                const qrcodeDoc = await QRcode.findOne({ product_id, qrcode_id: Number(token_id) });
                if (qrcodeDoc?.company_id) {
                    const pmc = await resolvePmc({
                        product_id,
                        company_id: qrcodeDoc.company_id,
                        qrcode_id: Number(token_id),
                        source_type: 'qr',
                        raw_value: buildPublicProductUrl(product_id, token_id)
                    });
                    pmc_code = pmc?.pmc_code || '';
                }
            } else if (pmcCodeFromClient) {
                pmc_code = String(pmcCodeFromClient);
            } else if (['barcode', 'gs1dl', 'nfc', 'rfid'].includes(String(identifier_type))) {
                // The scan pages now recognise registered codes from the label
                // index (no lookup first), so the PMC is resolved here instead.
                const mapping = await lookupProductForIdentifier(String(identifier_type), String(encryptData));
                if (mapping && String(mapping.product_id) === String(product_id)) {
                    const pmc = await resolvePmc({
                        product_id,
                        company_id: mapping.company_id,
                        source_type: String(identifier_type),
                        raw_value: String(encryptData).trim()
                    });
                    pmc_code = pmc?.pmc_code || '';
                }
            }
        } catch (error) {
            console.error('PMC resolution failed for recordScan:', error);
        }

        const created = await ScanRecord.create({
            product_id,
            qrcode_id: token_id != null ? Number(token_id) : undefined,
            encrypt_data: String(encryptData),
            user_id: user_id || undefined,
            scanned_at: new Date(),
            source: sourceNorm,
            identifier_type: identifierTypeNorm,
            ip,
            location: loc,
            security_verified: typeof security_verified === 'boolean' ? security_verified : null,
            security_qrcode_id: security_qrcode_id != null ? Number(security_qrcode_id) : null,
            pmc_code
        });

        res.status(201).json({
            status: 'success'
        });
        if (!loc?.country) fillLocation(created._id);
        return;
    } catch (error) {
        next(error);
    }
};

/**
 * Admin scan-history feed. Joins each scan with the (optional) logged-in user,
 * the product, and that user's reactions (like/dislike/buy) for the product.
 * Supports filtering (date range, product, user, source, security, reaction,
 * logged-in) + free-text search, with pagination.
 */
exports.getScanHistory = async (req: any, res: any, next: any) => {
    try {
        const {
            page = 1, limit = 25, from, to, product_id, user_id,
            source, security, reaction, loggedIn, q, username, location
        } = req.query || {};

        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 25));

        const match: any = {};
        if (product_id && mongoose.Types.ObjectId.isValid(String(product_id))) {
            match.product_id = new mongoose.Types.ObjectId(String(product_id));
        }
        if (user_id && mongoose.Types.ObjectId.isValid(String(user_id))) {
            match.user_id = new mongoose.Types.ObjectId(String(user_id));
        }
        // Consumers' scans only (client 2026-12-11): a scan made under an
        // employee or company account belongs to Staff scan records.
        if (!match.user_id) {
            const Employee = require('../models/employeeModel');
            const [empIds, companyIds] = await Promise.all([Employee.distinct('_id'), Company.distinct('_id')]);
            match.user_id = { $nin: [...empIds, ...companyIds] };
        }
        if (source === 'scan' || source === 'visit') match.source = source;
        if (from || to) {
            match.scanned_at = {};
            // Days in the viewer's time zone (?tz), as the dashboard counts them.
            const tzMs = (Number.isFinite(Number(req.query?.tz)) && Math.abs(Number(req.query?.tz)) <= 14 * 60 ? Number(req.query?.tz) : 0) * 60000;
            if (from) match.scanned_at.$gte = new Date(new Date(String(from)).getTime() + tzMs);
            if (to) { const d = new Date(String(to)); d.setHours(23, 59, 59, 999); match.scanned_at.$lte = new Date(d.getTime() + tzMs); }
        }
        if (security === 'verified') match.security_verified = true;
        else if (security === 'failed') match.security_verified = false;
        else if (security === 'na') match.security_verified = { $in: [null, undefined] };

        // Owner scope: a company — the products it owns (still honoring a
        // selected product); a normal DPP user — their own scans.
        const ownerScope = await resolveOwnerProductMatch(req);
        if (ownerScope?.kind === 'User') {
            Object.assign(match, ownerScope.filter);
        } else if (ownerScope) {
            match.product_id = match.product_id
                ? (ownerScope.ids.some((id: any) => String(id) === String(match.product_id)) ? match.product_id : { $in: [] })
                : { $in: ownerScope.ids };
        }
        // Only scans of products that still exist (client 2026-12-10), as on
        // the dashboard.
        {
            const liveSet = new Set((await Product.find({ is_deleted: { $ne: true } }).distinct('_id')).map(String));
            if (match.product_id && Array.isArray(match.product_id.$in)) match.product_id = { $in: match.product_id.$in.filter((id: any) => liveSet.has(String(id))) };
            else if (match.product_id) { if (!liveSet.has(String(match.product_id))) match.product_id = { $in: [] }; }
            else match.product_id = { $in: [...liveSet].map((id) => new mongoose.Types.ObjectId(id)) };
        }

        // Each scan's user, product and that user's reactions to it.
        const joinStages: any[] = [
            { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
            { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'products', localField: 'product_id', foreignField: '_id', as: 'product' } },
            { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
            {
                // Matched on user_id by the (user_id, product_id) index, then the
                // product: the same reactions, without reading them all per scan.
                $lookup: {
                    from: 'productreactions',
                    localField: 'user_id',
                    foreignField: 'user_id',
                    let: { pid: '$product_id' },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$product_id', '$$pid'] } } },
                        { $project: { reaction: 1 } }
                    ],
                    as: 'reactionsArr'
                }
            },
            { $addFields: { reactionValues: '$reactionsArr.reaction' } },
            {
                $addFields: {
                    like: { $in: ['like', '$reactionValues'] },
                    dislike: { $in: ['dislike', '$reactionValues'] },
                    buy: { $in: ['buy', '$reactionValues'] }
                }
            }
        ];

        // Filters on joined fields are resolved to ids first (who reacted,
        // which users / products match), so they run before the joins:
        // the same rows as matching after joining every scan (2026-12-11).
        const filterStages: any[] = [];
        // By name only: brands never see or search consumers' emails (GDPR
        // data minimisation, EU audit 2026-12-24).
        const usersMatching = async (rx: RegExp) => (await User.find({ name: rx }).select('_id').lean()).map((u: any) => u._id);
        if (reaction === 'like' || reaction === 'dislike' || reaction === 'buy') {
            const pairs = await ProductReaction.find({ reaction }).select('user_id product_id').lean();
            filterStages.push({ $match: pairs.length
                ? { $or: pairs.map((r: any) => ({ user_id: r.user_id, product_id: r.product_id })) }
                : { _id: { $in: [] } } });
        }
        if (loggedIn === 'true') filterStages.push({ $match: { user_id: { $ne: null } } });
        else if (loggedIn === 'false') filterStages.push({ $match: { user_id: { $in: [null, undefined] } } });

        // Dedicated who/where fields (alongside the catch-all `q` search below)
        // — who scanned it, and where it was scanned from.
        if (username && String(username).trim()) {
            const safe = String(username).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rx = new RegExp(safe, 'i');
            filterStages.push({ $match: { user_id: { $in: await usersMatching(rx) } } });
        }
        if (location && String(location).trim()) {
            const safe = String(location).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rx = new RegExp(safe, 'i');
            filterStages.push({
                $match: {
                    $or: [{ 'location.city': rx }, { 'location.region': rx }, { 'location.country': rx }]
                }
            });
        }

        if (q && String(q).trim()) {
            const safe = String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rx = new RegExp(safe, 'i');
            const [qUsers, qProducts] = await Promise.all([
                usersMatching(rx),
                Product.find({ $or: [{ name: rx }, { model: rx }] }).select('_id').lean().then((ps: any[]) => ps.map((p: any) => p._id))
            ]);
            filterStages.push({
                $match: {
                    $or: [
                        { user_id: { $in: qUsers } },
                        { product_id: { $in: qProducts } },
                        { 'location.city': rx }, { 'location.country': rx },
                        { pmc_code: rx }
                    ]
                }
            });
        }

        // Speed (2026-12-11): the joins run only for the page shown. Same
        // rows, order and total as before.
        const pageProject = {
            $project: {
                _id: 1, scanned_at: 1, source: 1, location: 1,
                security_verified: 1, security_qrcode_id: 1, qrcode_id: 1, pmc_code: 1,
                identifier_type: 1,
                like: 1, dislike: 1, buy: 1,
                user: {
                    _id: '$user._id', name: '$user.name',
                    userType: '$user.userType', country: '$user.country'
                },
                product: { _id: '$product._id', name: '$product.name', model: '$product.model' }
            }
        };
        const pipeline: any[] = [
            { $match: match },
            ...filterStages,
            { $sort: { scanned_at: -1 } },
            {
                $facet: {
                    data: [
                        { $skip: (pageNum - 1) * limitNum },
                        { $limit: limitNum },
                        ...joinStages,
                        pageProject
                    ],
                    total: [{ $count: 'count' }]
                }
            }
        ];

        const result = await ScanRecord.aggregate(pipeline);
        const data = result[0]?.data || [];
        const total = result[0]?.total?.[0]?.count || 0;
        // No email or IP address leaves the server here (GDPR, EU audit
        // 2026-12-24): a consumer is shown by name and a private consumer
        // ID, the same for all their scans but not their account id.
        const crypto = require('crypto');
        for (const r of data) {
            if (r.user && r.user._id) {
                r.user.ref = crypto.createHmac('sha256', String(process.env.JWT_SECRET || 'dpp'))
                    .update(String(r.user._id)).digest('hex').slice(0, 6).toUpperCase();
                delete r.user._id;
            } else if (r.user && !r.user._id) r.user = null;
            if (r.location) { delete r.location.ip; delete r.location.lat; delete r.location.lng; }
        }

        return res.status(200).json({ status: 'success', total, page: pageNum, limit: limitNum, data });
    } catch (error) {
        next(error);
    }
};

/**
 * Dashboard analytics: totals, scans-per-day series, source / security /
 * reaction / audience breakdowns, and top products / brands by scans.
 */
// Item categories are managed by the super admin — see utils/itemCategories.ts.
const { getItemCategories } = require('../utils/itemCategories');

// The companies the admin's Companies page lists: those whose brand the
// consumer app shows (not hidden, with products), and Yometel itself.
const countListedCompanies = async () => {
    const Brand = require('../models/brandModel');
    const [companies, brands, withProducts] = await Promise.all([
        Company.find({}).select('name role').lean(),
        Brand.find({ hidden: { $ne: true } }).sort({ createdAt: 1, _id: 1 }).select('name company_id').lean(),
        Product.find({ is_deleted: { $ne: true } }).distinct('company_id')
    ]);
    const owners = new Set(withProducts.map(String));
    const brandOf = new Map<string, string>();
    brands.forEach((b: any) => { const id = String(b.company_id); if (!brandOf.has(id)) brandOf.set(id, String(b.name || '')); });
    const isYometel = (name: any) => /^yometel$/i.test(String(name || '').trim());
    return companies.filter((c: any) => {
        if (['super', 'admin'].includes(c.role) || c.name === 'admin') return false;
        const id = String(c._id);
        return isYometel(c.name) || isYometel(brandOf.get(id)) || (brandOf.has(id) && owners.has(id));
    }).length;
};

exports.getAnalytics = async (req: any, res: any, next: any) => {
    try {
        const DAYS = 30;
        // Days in the viewer's time zone (?tz = the browser's
        // getTimezoneOffset() in minutes; none = UTC), so the trend's days
        // match the dates shown in the tables (EU time zones, 2026-12-17).
        const tzRaw = Number(req.query?.tz);
        const tzOff = Number.isFinite(tzRaw) && Math.abs(tzRaw) <= 14 * 60 ? Math.round(tzRaw) : 0;
        const tzName = `${tzOff <= 0 ? '+' : '-'}${String(Math.floor(Math.abs(tzOff) / 60)).padStart(2, '0')}:${String(Math.abs(tzOff) % 60).padStart(2, '0')}`;
        const startShifted = new Date(Date.now() - tzOff * 60000);
        startShifted.setUTCHours(0, 0, 0, 0);
        startShifted.setUTCDate(startShifted.getUTCDate() - (DAYS - 1));
        const since = new Date(startShifted.getTime() + tzOff * 60000);

        // Optional owner scope: when present, every metric is restricted to the
        // owner's products (used by company/user dashboards).
        const ownerScope = await resolveOwnerProductMatch(req);
        let pFilter: any = ownerScope ? ownerScope.filter : {};

        // Optional Traceability Overview filters (date range, item category,
        // origin country, destination country, city) — all applied on top of
        // the owner scope above. item_category/origin_country live on Product,
        // so those two are resolved into a product_id $in list first.
        const q = req.query || {};
        const scanMatch: any = { ...pFilter };
        if (q.date_from || q.date_to) {
            scanMatch.scanned_at = {};
            if (q.date_from) scanMatch.scanned_at.$gte = new Date(String(q.date_from));
            if (q.date_to) {
                const to = new Date(String(q.date_to));
                to.setHours(23, 59, 59, 999);
                scanMatch.scanned_at.$lte = to;
            }
        }
        if (q.destination_country) scanMatch['location.country'] = String(q.destination_country);
        if (q.city) scanMatch['location.city'] = String(q.city);
        if (q.item_category || q.origin_country) {
            const productFilter: any = { is_deleted: { $ne: true } };
            if (ownerScope?.kind === 'Company') productFilter._id = { $in: ownerScope.ids };
            if (q.item_category) productFilter.itemCategory = String(q.item_category);
            if (q.origin_country) productFilter['traceabilityEsg.madeIn'] = String(q.origin_country);
            const matchingIds = await Product.find(productFilter).distinct('_id');
            scanMatch.product_id = { $in: matchingIds };
            // Superseded — the resolved id list above already folds in the
            // owner scope, so drop the separate product_id filter to avoid
            // an accidental double $in that mongoose can't merge.
            delete pFilter.product_id;
        }
        // Only scans of products that still exist (client 2026-12-10): a
        // deleted product's scans made rows that opened "Product not found"
        // and figures no product page could show.
        const liveIds = await Product.find({ is_deleted: { $ne: true } }).distinct('_id');
        const liveSet = new Set(liveIds.map(String));
        if (scanMatch.product_id && Array.isArray(scanMatch.product_id.$in)) {
            scanMatch.product_id = { $in: scanMatch.product_id.$in.filter((id: any) => liveSet.has(String(id))) };
        } else {
            scanMatch.product_id = { $in: liveIds };
        }
        // The admin's figures count consumers' scans, as the Consumer scans page
        // lists them: not a page opened from a link ('visit'), not staff
        // (client 2026-12-31). A consumer's own figures stay as they were.
        const sourceScope = { ...scanMatch };
        if (ownerScope?.kind !== 'User') {
            const [empIds, staffCompanyIds] = await Promise.all([require('../models/employeeModel').distinct('_id'), Company.distinct('_id')]);
            sourceScope.user_id = { $nin: [...empIds, ...staffCompanyIds] };
            Object.assign(scanMatch, { user_id: sourceScope.user_id, source: { $ne: 'visit' } });
        }
        pFilter = scanMatch;
        const scanScopeStage = [{ $match: pFilter }];
        // Scans in the last 30 days and in the 30 days before them, to compare
        // like with like (not when a date range is chosen).
        const before = new Date(since.getTime() - DAYS * 86400000);
        const [scansLast30, scansPrev30, listedCompanies] = await Promise.all([
            pFilter.scanned_at ? null : ScanRecord.countDocuments({ ...pFilter, scanned_at: { $gte: since } }),
            pFilter.scanned_at ? null : ScanRecord.countDocuments({ ...pFilter, scanned_at: { $gte: before, $lt: since } }),
            ownerScope ? null : countListedCompanies()
        ]);

        const [
            totalScans, totalUsers, totalCompanies, totalProducts,
            uniqueScannerIds, byDayAgg, sourceAgg, securityAgg, reactionsAgg,
            loggedInScans, identifierTypeAgg, uniquePmcCodes
        ] = await Promise.all([
            ScanRecord.countDocuments({ ...pFilter }),
            User.countDocuments({ role: 'User' }),
            Company.countDocuments({}),
            ownerScope ? Promise.resolve(ownerScope.ids.length) : Product.countDocuments({ is_deleted: { $ne: true } }),
            ScanRecord.distinct('user_id', { user_id: { $ne: null }, ...pFilter }),
            ScanRecord.aggregate([
                { $match: { scanned_at: { $gte: since }, ...pFilter } },
                { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$scanned_at', timezone: tzName } }, count: { $sum: 1 } } }
            ]),
            ScanRecord.aggregate([{ $match: sourceScope }, { $group: { _id: '$source', count: { $sum: 1 } } }]),
            ScanRecord.aggregate([...scanScopeStage, { $group: { _id: '$security_verified', count: { $sum: 1 } } }]),
            // Reactions have no 'source' of their own.
            ProductReaction.aggregate([{ $match: sourceScope }, { $group: { _id: '$reaction', count: { $sum: 1 } } }]),
            ScanRecord.countDocuments({ $and: [pFilter, { user_id: { $ne: null } }] }),
            ScanRecord.aggregate([...scanScopeStage, { $group: { _id: '$identifier_type', count: { $sum: 1 } } }]),
            ScanRecord.distinct('pmc_code', { pmc_code: { $nin: [null, ''] }, ...pFilter })
        ]);

        // Codes made for the products in scope (admin Home, client
        // 2026-12-16): all of them, and those made in the last 30 days (a
        // code's id holds the time it was made).
        const codeScope = { product_id: { $in: (ownerScope ? ownerScope.ids : liveIds).filter((id: any) => liveSet.has(String(id))) } };
        const [totalCodes, codesLast30] = await Promise.all([
            QRcode.countDocuments(codeScope),
            QRcode.countDocuments({ ...codeScope, _id: { $gte: mongoose.Types.ObjectId.createFromTime(Math.floor((Date.now() - 30 * 86400000) / 1000)) } }),
        ]);

        // --- Traceability Overview dashboard additions ---
        // Speed (2026-12-11): scans are grouped by product once and joined to
        // the products in memory, instead of a product $lookup per scan in
        // five pipelines. Same figures as before.
        const [
            byProductAgg, countryAgg, uniqueItemsAgg, storesAgg,
            originCountryOptions, cityOptions
        ] = await Promise.all([
            ScanRecord.aggregate([
                ...scanScopeStage,
                { $group: {
                    _id: '$product_id',
                    count: { $sum: 1 },
                    cities: { $push: '$location.city' },
                    countries: { $push: '$location.country' },
                    ips: { $push: '$ip' }
                }}
            ]),
            ScanRecord.aggregate([
                ...scanScopeStage,
                { $match: { 'location.country': { $nin: [null, ''] } } },
                { $group: { _id: '$location.country', count: { $sum: 1 } } },
                { $sort: { count: -1, _id: 1 } }
            ]),
            ScanRecord.aggregate([
                ...scanScopeStage,
                { $match: { qrcode_id: { $ne: null } } },
                { $group: { _id: { p: '$product_id', q: '$qrcode_id' } } },
                { $count: 'total' }
            ]),
            // No dedicated "retail store" entity exists in this data model —
            // approximated as distinct (ip, city) pairs seen across scans.
            ScanRecord.aggregate([
                ...scanScopeStage,
                { $match: { ip: { $nin: [null, ''] } } },
                { $group: { _id: { ip: '$ip', city: '$location.city' } } },
                { $count: 'total' }
            ]),
            Product.distinct('traceabilityEsg.madeIn', { is_deleted: { $ne: true }, 'traceabilityEsg.madeIn': { $nin: [null, ''] } }),
            ScanRecord.distinct('location.city', { 'location.city': { $nin: [null, ''] } })
        ]);

        // --- "vs last 30 days" deltas: same 5 cumulative KPIs, but as they
        // stood 30 days ago (scanned_at <= cutoff), so the dashboard can show
        // how much each has grown since then. ---
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const asOfMatch = { ...pFilter, scanned_at: { ...(pFilter.scanned_at || {}), $lte: thirtyDaysAgo } };
        const [
            scansAsOf, uniqueItemsAsOfAgg, productsAsOfAgg, storesAsOfAgg, countriesAsOfAgg
        ] = await Promise.all([
            ScanRecord.countDocuments(asOfMatch),
            ScanRecord.aggregate([
                { $match: { ...asOfMatch, qrcode_id: { $ne: null } } },
                { $group: { _id: { p: '$product_id', q: '$qrcode_id' } } },
                { $count: 'total' }
            ]),
            ScanRecord.aggregate([
                { $match: asOfMatch },
                { $group: { _id: '$product_id' } }
            ]),
            ScanRecord.aggregate([
                { $match: { ...asOfMatch, ip: { $nin: [null, ''] } } },
                { $group: { _id: { ip: '$ip', city: '$location.city' } } },
                { $count: 'total' }
            ]),
            ScanRecord.aggregate([
                { $match: { ...asOfMatch, 'location.country': { $nin: [null, ''] } } },
                { $group: { _id: '$location.country' } },
                { $count: 'total' }
            ])
        ]);
        // The products (and their companies) the scans above belong to, once.
        const productIds = Array.from(new Set([...byProductAgg, ...productsAsOfAgg].map((r: any) => String(r._id))));
        const productDocs = productIds.length
            ? await Product.find({ _id: { $in: productIds } }).select('name company_id itemCategory skuStyleNumber traceabilityEsg.madeIn').lean()
            : [];
        const productById = new Map<string, any>(productDocs.map((p: any) => [String(p._id), p]));
        const companyIds = Array.from(new Set(productDocs.map((p: any) => p.company_id).filter(Boolean).map(String)));
        const companyDocs = companyIds.length ? await Company.find({ _id: { $in: companyIds } }).select('name').lean() : [];
        const companyNameById = new Map<string, any>(companyDocs.map((c: any) => [String(c._id), c.name]));
        // Equal counts in a fixed order (by name), so the lists don't
        // reshuffle between loads as they used to.
        const byCount = (a: any, b: any) => b.count - a.count || String(a.name ?? '').localeCompare(String(b.name ?? ''));
        const categoryOf = (p: any) => (p.itemCategory == null ? 'others' : p.itemCategory);
        const hasSku = (p: any) => p && p.skuStyleNumber != null && p.skuStyleNumber !== '';
        // Scans of products that exist (the old pipelines' $unwind dropped the rest).
        const scannedProducts = byProductAgg.filter((r: any) => productById.has(String(r._id)));

        const topProductsAgg = byProductAgg
            .map((r: any) => ({ _id: r._id, count: r.count, name: productById.get(String(r._id))?.name ?? 'Unknown' }))
            .sort(byCount).slice(0, 6);
        const brandCounts = new Map<string, any>();
        scannedProducts.forEach((r: any) => {
            const cid = productById.get(String(r._id)).company_id;
            const key = String(cid ?? '');
            const row = brandCounts.get(key) || { _id: cid ?? null, count: 0 };
            row.count += r.count;
            brandCounts.set(key, row);
        });
        const topBrandsAgg = [...brandCounts.values()]
            .map((r: any) => ({ _id: r._id, count: r.count, name: companyNameById.get(String(r._id)) ?? 'Unknown' }))
            .sort(byCount).slice(0, 6);
        const categoryAgg: any[] = [];
        {
            const m = new Map<string, number>();
            scannedProducts.forEach((r: any) => { const k = categoryOf(productById.get(String(r._id))); m.set(k, (m.get(k) || 0) + r.count); });
            m.forEach((count, _id) => categoryAgg.push({ _id, count }));
        }
        const skuCount = (rows: any[]) => new Set(rows.map((r: any) => productById.get(String(r._id))).filter(hasSku).map((p: any) => p.skuStyleNumber)).size;
        const uniqueSkusAgg = [{ total: skuCount(byProductAgg) }];
        const uniqueSkusAsOfAgg = [{ total: skuCount(productsAsOfAgg) }];
        const traceRowsAgg = scannedProducts.map((r: any) => {
            const p = productById.get(String(r._id));
            return {
                _id: r._id,
                productName: p.name,
                itemCategory: categoryOf(p),
                skuStyleNumber: p.skuStyleNumber,
                originCountry: p.traceabilityEsg?.madeIn,
                totalScanned: r.count,
                cities: r.cities,
                countries: r.countries,
                ips: r.ips
            };
        }).sort((a: any, b: any) => b.totalScanned - a.totalScanned || String(a.productName ?? '').localeCompare(String(b.productName ?? ''))).slice(0, 25);

        // Percent grown since 30 days ago — null when there's nothing to
        // compare against yet (so the UI can show e.g. "New" instead of a
        // misleading 0%/divide-by-zero result).
        const pctVs30d = (current: number, past: number) => (past > 0 ? Math.round(((current - past) / past) * 1000) / 10 : null);

        const dayMap: any = {};
        byDayAgg.forEach((d: any) => { dayMap[d._id] = d.count; });
        const scansByDay: any[] = [];
        for (let i = 0; i < DAYS; i++) {
            const dt = new Date(startShifted);
            dt.setUTCDate(startShifted.getUTCDate() + i);
            const key = dt.toISOString().slice(0, 10);
            scansByDay.push({ date: key, count: dayMap[key] || 0 });
        }

        const source = { scan: 0, visit: 0 };
        sourceAgg.forEach((s: any) => { if (s._id === 'visit') source.visit = s.count; else source.scan += s.count; });

        const security = { verified: 0, failed: 0, na: 0 };
        securityAgg.forEach((s: any) => {
            if (s._id === true) security.verified = s.count;
            else if (s._id === false) security.failed = s.count;
            else security.na += s.count;
        });

        const reactions: any = { like: 0, dislike: 0, buy: 0 };
        reactionsAgg.forEach((r: any) => { if (reactions[r._id] !== undefined) reactions[r._id] = r.count; });

        // How scanned items were identified — qr (this platform's own minted
        // codes) vs. barcode/nfc/rfid/gs1dl (externally captured, resolved via
        // the ProductIdentifier mapping). This is the PMC-era view of "Source"
        // above, which only distinguishes scan-vs-visit.
        const identifierTypes: any = { qr: 0, barcode: 0, nfc: 0, rfid: 0, gs1dl: 0 };
        identifierTypeAgg.forEach((i: any) => { if (identifierTypes[i._id] !== undefined) identifierTypes[i._id] = i.count; });

        // Category donut: the managed category order, so the legend is stable
        // even for categories with zero scans.
        const itemCategories = await getItemCategories();
        const ITEM_CATEGORY_KEYS = itemCategories.map((c: any) => c.key);
        const categoryCountMap: any = {};
        categoryAgg.forEach((c: any) => { categoryCountMap[c._id] = c.count; });
        const categoryBreakdown = ITEM_CATEGORY_KEYS.map((key: string) => ({ category: key, count: categoryCountMap[key] || 0 }));

        const countryBreakdown = countryAgg.map((c: any) => ({ country: c._id, count: c.count }));
        // Table columns: every country with at least one scan, most-scanned first.
        const topDestinationCountries = countryBreakdown.map((c: any) => c.country);

        const traceabilityOverview = traceRowsAgg.map((row: any) => {
            const destinationBreakdown: any = {};
            topDestinationCountries.forEach((c: string) => { destinationBreakdown[c] = 0; });
            (row.countries || []).forEach((c: string) => {
                if (c) destinationBreakdown[c] = (destinationBreakdown[c] || 0) + 1;
            });

            const cityCounts: any = {};
            (row.cities || []).forEach((c: string) => { if (c) cityCounts[c] = (cityCounts[c] || 0) + 1; });
            const topCities = Object.keys(cityCounts).sort((a, b) => cityCounts[b] - cityCounts[a]).slice(0, 3);

            const storeKeys = new Set((row.ips || []).filter(Boolean).map((ip: string, i: number) => `${ip}|${(row.cities || [])[i] || ''}`));

            return {
                // The product itself, so a row can open its Product Journey.
                productId: row._id,
                productName: row.productName || '',
                itemCategory: row.itemCategory,
                skuStyleNumber: row.skuStyleNumber || '',
                originCountry: row.originCountry || '',
                totalScanned: row.totalScanned,
                destinationBreakdown,
                topCities,
                stores: storeKeys.size
            };
        });

        const verifiedTotal = security.verified + security.failed;
        const dataIntegrity = verifiedTotal > 0 ? Math.round((security.verified / verifiedTotal) * 1000) / 10 : 100;

        return res.status(200).json({
            status: 'success',
            data: {
                totals: {
                    scans: totalScans,
                    users: totalUsers,
                    companies: listedCompanies ?? totalCompanies,
                    products: totalProducts,
                    scansLast30,
                    scansPrev30,
                    codes: totalCodes,
                    codesLast30,
                    uniqueScanners: (uniqueScannerIds || []).filter(Boolean).length,
                    uniquePmcs: (uniquePmcCodes || []).filter(Boolean).length,
                    uniqueItems: uniqueItemsAgg[0]?.total || 0,
                    uniqueSkus: uniqueSkusAgg[0]?.total || 0,
                    // See the traceRowsAgg comment above — an estimate, not a
                    // tracked entity.
                    retailStores: storesAgg[0]?.total || 0,
                    countries: countryBreakdown.length,
                    dataIntegrity,
                    // "vs last 30 days" — percent grown since the same metric's
                    // value 30 days ago; null means there's no 30-day-old
                    // baseline yet (too new to compare).
                    deltas: {
                        scans: pctVs30d(totalScans, scansAsOf),
                        uniqueItems: pctVs30d(uniqueItemsAgg[0]?.total || 0, uniqueItemsAsOfAgg[0]?.total || 0),
                        uniqueSkus: pctVs30d(uniqueSkusAgg[0]?.total || 0, uniqueSkusAsOfAgg[0]?.total || 0),
                        retailStores: pctVs30d(storesAgg[0]?.total || 0, storesAsOfAgg[0]?.total || 0),
                        countries: pctVs30d(countryBreakdown.length, countriesAsOfAgg[0]?.total || 0)
                    }
                },
                scansByDay,
                source,
                security,
                reactions,
                identifierTypes,
                audience: { loggedIn: loggedInScans, guest: Math.max(0, totalScans - loggedInScans) },
                topProducts: topProductsAgg,
                topBrands: topBrandsAgg,
                categoryBreakdown,
                countryBreakdown,
                destinationColumns: topDestinationCountries,
                traceabilityOverview,
                filterOptions: {
                    itemCategories: ITEM_CATEGORY_KEYS,
                    // key -> display name, for the donut legend, filter and table.
                    itemCategoryLabels: Object.fromEntries(itemCategories.map((c: any) => [c.key, c.label])),
                    originCountries: (originCountryOptions || []).filter(Boolean).sort(),
                    destinationCountries: countryBreakdown.map((c: any) => c.country),
                    cities: (cityOptions || []).filter(Boolean).sort()
                }
            }
        });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /qrcode/scan/history/mine?user_id=&product_id=
 * One user's own scan/visit timeline for a single product — powers the
 * consumer Product History page (screenshot #11). Newest first.
 */
exports.getMyProductScanHistory = async (req: any, res: any, next: any) => {
    try {
        const { user_id, product_id } = req.query || {};
        if (!user_id || !mongoose.Types.ObjectId.isValid(String(user_id))
            || !product_id || !mongoose.Types.ObjectId.isValid(String(product_id))) {
            return res.status(400).json({ status: 'fail', message: 'user_id and product_id are required' });
        }
        const rows = await ScanRecord.find({
            user_id: new mongoose.Types.ObjectId(String(user_id)),
            product_id: new mongoose.Types.ObjectId(String(product_id)),
        })
            .sort({ scanned_at: -1 })
            .limit(200)
            .lean();
        const data = rows.map((r: any) => ({
            _id: r._id,
            source: r.source === 'visit' ? 'visit' : 'scan',
            scanned_at: r.scanned_at,
            location: r.location || null,
        }));
        return res.status(200).json({ status: 'success', data });
    } catch (error) {
        next(error);
    }
};

exports.getScannedProducts = async (req: any, res: any, next: any) => {
    try {
        const { user_id } = req.query || {};
        const matchStage: any = {};

        if (user_id && mongoose.Types.ObjectId.isValid(String(user_id))) {
            matchStage.user_id = new mongoose.Types.ObjectId(String(user_id));
        }

        const pipeline: any[] = [];
        if (Object.keys(matchStage).length > 0) {
            pipeline.push({ $match: matchStage });
        }

        pipeline.push(
            { $sort: { scanned_at: -1 } },
            {
                $group: {
                    _id: '$encrypt_data',
                    latest: { $first: '$$ROOT' },
                    // Track every source seen for this code so the consumer
                    // History screen can tell "ever scanned" from "ever visited"
                    // (the latest record alone is misleading — opening the
                    // product page records a 'visit' right after a 'scan').
                    sources: { $addToSet: '$source' },
                    firstScanAt: {
                        $min: {
                            $cond: [{ $ne: ['$source', 'visit'] }, '$scanned_at', null]
                        }
                    }
                }
            },
            {
                // Only what the lists show (name, photo, brand, price...):
                // the whole passports made this answer ~800 KB / ~9 s. A
                // product page loads its full passport itself.
                $lookup: {
                    from: 'products',
                    localField: 'latest.product_id',
                    foreignField: '_id',
                    pipeline: [
                        { $project: { name: 1, model: 1, images: 1, videos: 1, brandInfo: 1, price: 1, currency: 1, productType: 1, color: 1, size: 1, company_id: 1, itemCategory: 1, skuStyleNumber: 1, gtin: 1, is_deleted: 1 } }
                    ],
                    as: 'product'
                }
            },
            { $unwind: '$product' },
            // Hidden products (is_deleted, e.g. the non-apparel demo
            // products since 2026-12-08) are not in the shopper's history.
            { $match: { 'product.is_deleted': { $ne: true } } },
            { $sort: { 'latest.scanned_at': -1 } }
        );

        const records = await ScanRecord.aggregate(pipeline);
        const data = records.map((record: any) => {
            const normalizedProduct = normalizeProductMedia(record.product || {});
            const sources: string[] = Array.isArray(record.sources) ? record.sources : [];
            const everScanned = sources.some((s) => s !== 'visit');
            const everVisited = sources.includes('visit');
            return {
                ...normalizedProduct,
                token_id: record.latest?.qrcode_id,
                pmc_code: record.latest?.pmc_code || null,
                scannedAt: new Date(record.latest?.scanned_at || Date.now()).getTime(),
                firstScannedAt: record.firstScanAt ? new Date(record.firstScanAt).getTime() : null,
                scannedQRCode: record.latest?.encrypt_data || '',
                everScanned,
                everVisited,
                // Kept for backward compatibility with older clients.
                visitSource: record.latest?.source === 'visit' ? 'visit' : 'scan'
            };
        });

        return res.status(200).json({
            status: 'success',
            data
        });
    } catch (error) {
        next(error);
    }
};

exports.getProductInfoWithQRCodeID = async (req: any, res: any, next: any) => { 
    try {
        const data = await QRcode.findById(req.params.id).populate('company_id');
        console.log(data);

        if(data.product_id) {
            const product = await Product.findById(data.product_id);
            const serials = await Serials.find({product_id:data.product_id,qrcode_id:data.qrcode_id});
            const normalizedProduct = normalizeProductMedia(product?._doc || {});

            const qrcodeImage = await qrcode.toDataURL(buildPublicProductUrl(product._id, data.qrcode_id));

            const resData = {
                token_id: data.qrcode_id,
                location: data.company_id.location,
                ...normalizedProduct,
                serialInfos:serials,
                qrcode_img: qrcodeImage,
                company:data.company_id
            };
            
            res.status(200).json({
                status: 'success',
                data: resData,
                type: 'Product'
            });
        }
    } catch (error) {
        next(error);
    }
};


exports.getProductInfoWithSerial = async(req:any, res:any, next:any) => {
    try {
        const serialData = req.body.data
        const serialInfo = await Serials.findOne({type:serialData.type,serial:serialData.serial}).populate('company_id')
        if(serialInfo) {
            const product = await Product.findById(serialInfo.product_id);
            console.log(product);
            const serials = await Serials.find({product_id:serialInfo.product_id,qrcode_id:serialInfo.qrcode_id});
            const normalizedProduct = normalizeProductMedia(product?._doc || {});
            const qrcodeImage = await qrcode.toDataURL(buildPublicProductUrl(product._id, serialInfo.qrcode_id));

            const resData = {
                token_id: serialInfo.qrcode_id,
                location: serialInfo.company_id.location,
                ...normalizedProduct,
                serialInfos:serials,
                qrcode_img: qrcodeImage,
                company:serialInfo.company_id
            };
            
            res.status(200).json({
                status: 'success',
                data: resData,
                type: 'Product'
            });
        }

    }
    catch(error) {

    }
}

// Returns { qrcode_id, identifiers } per item — same existing-QRcode-only set
// as getQRcodesWithProductId above (not a blind 1..total_minted_amount loop),
// so the two responses always describe exactly the same surviving items.
exports.getSerials = async(req:any, res:any, next:any) => {
    try {
        const product = await Product.findById(req.body.product_id);
        const range = product ? resolveQrcodeIdRange(req, product.total_minted_amount) : null;

        let data: any[] = [];
        if (range) {
            const [start, end] = range;
            const existing = await QRcode.find({
                product_id: req.body.product_id,
                qrcode_id: { $gte: start, $lte: end }
            }).sort({ qrcode_id: 1 });
            const qrcodeIds = existing.map((doc: any) => doc.qrcode_id);

            const serials = await Serials.find({ product_id: req.body.product_id, qrcode_id: { $in: qrcodeIds } });
            // One PMC per (product_id, qrcode_id) — fetched once for the whole
            // product and matched by qrcode_id below so the admin UI/print
            // export can display it alongside each item's other identifiers
            // without any change on their end (they just render whatever
            // {type, serial} pairs this endpoint returns per item).
            const pmcs = await PMC.find({ product_id: req.body.product_id, qrcode_id: { $in: qrcodeIds } });
            const pmcByQrcodeId = new Map(pmcs.map((pmc: any) => [pmc.qrcode_id, pmc.pmc_code]));

            data = qrcodeIds.map((qrcodeId: number) => {
                const serial = serials.filter((item: any) => item.qrcode_id === qrcodeId);
                const pmcCode = pmcByQrcodeId.get(qrcodeId);
                return {
                    qrcode_id: qrcodeId,
                    identifiers: pmcCode ? [...serial, { type: 'PMC Code', serial: pmcCode }] : serial
                };
            });
        }

        res.status(200).json({
            status: 'success',
            data
        });

    } catch (error) {
        next(error);
    }
}

// Generate Security QR Codes (independent from regular QR codes)
exports.generateSecurityQRCodes = async (req: any, res: any, next: any) => {
    try {
        const { product_id, amount, company_id } = req.body;
        
        if (!product_id || !amount || !company_id) {
            return res.status(400).json({
                status: 'fail',
                message: 'product_id, amount, and company_id are required'
            });
        }

        const product = await Product.findById(product_id);
        if (!product) {
            return res.status(404).json({
                status: 'fail',
                message: 'Product not found'
            });
        }

        // Get current max security_qrcode_id for this product
        const maxSecurityQR = await SecurityQRCode.findOne({ product_id })
            .sort({ security_qrcode_id: -1 })
            .limit(1);
        
        let startId = maxSecurityQR ? maxSecurityQR.security_qrcode_id + 1 : 1;
        const encryptedKeys = [];

        // Generate security QR codes
        for (let i = 0; i < amount; i++) {
            const security_qrcode_id = startId + i;
            const stringdata = JSON.stringify({
                product_id: product._id,
                security_token_id: security_qrcode_id
            });
            const encryptData = encrypt(stringdata);

            // Save to database
            await SecurityQRCode.create({
                product_id: product._id,
                company_id: company_id,
                security_qrcode_id: security_qrcode_id,
                encrypted_key: encryptData
            });

            // Every Security QR code gets a PMC too, same as a regular minted
            // QR code — see getSerials above for the qrcode_id equivalent.
            try {
                await resolvePmc({
                    product_id: product._id,
                    company_id,
                    security_qrcode_id,
                    source_type: 'qr',
                    raw_value: encryptData
                });
            } catch (error) {
                console.error('PMC resolution failed for security QR code:', error);
            }

            encryptedKeys.push(encryptData);
        }

        // @ts-ignore
        global.io.emit('Refresh product data');

        res.status(200).json({
            status: 'success',
            data: encryptedKeys
        });
    } catch (error) {
        next(error);
    }
};

// Get Security QR Codes for a product
exports.getSecurityQRCodes = async (req: any, res: any, next: any) => {
    try {
        const { product_id, page = 1 } = req.body;
        
        if (!product_id) {
            return res.status(400).json({
                status: 'fail',
                message: 'product_id is required'
            });
        }

        const securityQRCodes = await SecurityQRCode.find({ product_id })
            .sort({ security_qrcode_id: 1 })
            .skip((page - 1) * 100)
            .limit(100);

        // One PMC per Security QR code — items minted before this existed
        // won't have one yet, so lazily create it here the same way
        // getPublicProductPayload does for regular QR scans (idempotent
        // find-or-create; later fetches just return the same one).
        const securityQrcodeIds = securityQRCodes.map((sqrc: any) => sqrc.security_qrcode_id);
        const pmcs = await PMC.find({ product_id, security_qrcode_id: { $in: securityQrcodeIds } });
        const pmcBySecurityQrcodeId = new Map(pmcs.map((pmc: any) => [pmc.security_qrcode_id, pmc.pmc_code]));

        const data = await Promise.all(securityQRCodes.map(async (sqrc: any) => {
            let pmc_code = pmcBySecurityQrcodeId.get(sqrc.security_qrcode_id) || null;
            if (!pmc_code) {
                try {
                    const pmc = await resolvePmc({
                        product_id: sqrc.product_id,
                        company_id: sqrc.company_id,
                        security_qrcode_id: sqrc.security_qrcode_id,
                        source_type: 'qr',
                        raw_value: sqrc.encrypted_key
                    });
                    pmc_code = pmc?.pmc_code || null;
                } catch (error) {
                    console.error('PMC resolution failed for security QR code:', error);
                }
            }
            return {
                security_qrcode_id: sqrc.security_qrcode_id,
                encrypted_key: sqrc.encrypted_key,
                pmc_code
            };
        }));
        const totalCount = await SecurityQRCode.countDocuments({ product_id });

        res.status(200).json({
            status: 'success',
            data,
            total: totalCount,
            page: page
        });
    } catch (error) {
        next(error);
    }
};

// Marks the next `count` (unprinted, in security_qrcode_id order) Security
// QR codes as printed — mirrors productController.printQRCodes, but against
// SecurityQRCode's own counter (security_printed_amount) since Security QR
// codes are a separate id space from regular QR codes.
exports.printSecurityQRCodes = async (req: any, res: any, next: any) => {
    try {
        const product = await Product.findById(req.params.productId);
        if (!product) {
            return res.status(404).json({ status: 'fail', message: 'Product not found' });
        }
        const total = await SecurityQRCode.countDocuments({ product_id: product._id });
        const count = Number(req.body.count) || 0;
        const printed = product.security_printed_amount || 0;
        const newPrinted = total >= printed + count ? printed + count : total;

        await Product.updateOne({ _id: product._id }, { $set: { security_printed_amount: newPrinted } });
        const updated = await Product.findById(product._id).lean();

        res.status(200).json({ status: 'success', data: updated });
    } catch (error) {
        next(error);
    }
};

// Deletes one specific Security QR code — mirrors deleteQrcode above.
exports.deleteSecurityQrcode = async (req: any, res: any, next: any) => {
    try {
        const { productId, securityQrcodeId } = req.params;
        const numericId = Number(securityQrcodeId);
        if (!mongoose.Types.ObjectId.isValid(String(productId)) || !Number.isFinite(numericId)) {
            return res.status(400).json({ status: 'fail', message: 'Invalid productId/securityQrcodeId' });
        }

        const doc = await SecurityQRCode.findOneAndDelete({ product_id: productId, security_qrcode_id: numericId });
        if (!doc) {
            return res.status(404).json({ status: 'fail', message: 'Security QR code not found' });
        }

        res.status(200).json({ status: 'success', data: null });
    } catch (error) {
        next(error);
    }
};

// Get product info by encrypted key for web page (public endpoint)
exports.getProductByKey = async (req: any, res: any, next: any) => {
    try {
        const { key } = req.params;
        
        if (!key) {
            return res.status(400).json({
                status: 'fail',
                message: 'Product key is required'
            });
        }

        // Decrypt the key to get product_id and token_id
        const data = JSON.parse(decrypt(key));
        
        if (!data.product_id) {
            return res.status(404).json({
                status: 'fail',
                message: 'Invalid product key'
            });
        }

        const product = await Product.findById(data.product_id).populate('company_id');
        if (!product) {
            return res.status(404).json({
                status: 'fail',
                message: 'Product not found'
            });
        }

        const normalizedProduct = normalizeProductMedia(product._doc || {});
        
        // Return only the data needed for the public web page
        const webProductData = {
            name: normalizedProduct.name || '',
            model: normalizedProduct.model || '',
            detail: normalizedProduct.detail || '',
            images: normalizedProduct.images || [],
            company: product.company_id ? {
                name: product.company_id.name || '',
                _id: product.company_id._id
            } : null,
            company_id: product.company_id ? {
                name: product.company_id.name || '',
                _id: product.company_id._id
            } : null
        };

        res.status(200).json({
            status: 'success',
            data: webProductData
        });
    } catch (error) {
        console.error('Error in getProductByKey:', error);
        res.status(400).json({
            status: 'fail',
            message: 'Invalid product key or error processing request'
        });
    }
};

// Public product endpoint for URL-format QR codes: /product/:productId/:qrcodeId
exports.getPublicProductByIds = async (req: any, res: any, next: any) => {
    try {
        const { productId, qrcodeId } = req.params;
        if (!productId || qrcodeId == null) {
            return res.status(400).json({
                status: 'fail',
                message: 'productId and qrcodeId are required'
            });
        }

        const payload = await getPublicProductPayload(productId, qrcodeId);
        if (!payload) {
            return res.status(404).json({
                status: 'fail',
                message: 'Product not found'
            });
        }

        return res.status(200).json({
            status: 'success',
            data: payload,
            type: 'Product'
        });
    } catch (error) {
        next(error);
    }
};

// Public product endpoint for GS1 Digital Links: /01/:gtin/21/:serial
exports.getPublicProductByGs1 = async (req: any, res: any, next: any) => {
    try {
        const item = await resolveItemFromScan(`https://id.gs1.org/01/${req.params.gtin}/21/${req.params.serial}`);
        let payload = item ? await getPublicProductPayload(item.productId, item.qrcodeId) : null;
        if (!payload) {
            // A link made on the "GS1 Digital Link" tab whose item has no QR
            // code of its own: the product's first item is shown.
            const gtin = String(req.params.gtin).replace(/\D/g, '');
            const serial = String(req.params.serial).replace(/[^\w.-]/g, '').replace(/\./g, '\\.');
            const link = gtin && serial ? await ProductIdentifier.findOne({ source_type: 'gs1dl', raw_value: { $regex: `/01/${gtin}/21/${serial}$` } }).select('product_id').lean() : null;
            const first = link ? await QRcode.findOne({ product_id: link.product_id }).sort({ qrcode_id: 1 }).select('qrcode_id').lean() : null;
            payload = first ? await getPublicProductPayload(String(link.product_id), first.qrcode_id) : null;
        }
        if (!payload) {
            return res.status(404).json({ status: 'fail', message: 'Product not found' });
        }
        return res.status(200).json({ status: 'success', data: payload, type: 'Product' });
    } catch (error) {
        next(error);
    }
};

// Resolve QR URL to product payload and optionally verify it matches expected URL.
exports.resolveProductByQrUrl = async (req: any, res: any, next: any) => {
    try {
        const qrUrl = String(req.body?.qrUrl || '').trim();
        const expectedQrUrl = String(req.body?.expectedQrUrl || '').trim();

        if (!qrUrl) {
            return res.status(400).json({
                status: 'fail',
                message: 'qrUrl is required'
            });
        }

        const parsed = await resolveItemFromScan(qrUrl);
        if (!parsed) {
            return res.status(400).json({
                status: 'fail',
                message: 'Invalid product QR URL'
            });
        }

        const payload = await getPublicProductPayload(parsed.productId, parsed.qrcodeId);
        if (!payload) {
            return res.status(404).json({
                status: 'fail',
                message: 'Product not found'
            });
        }

        const scannedNormalizedUrl = buildPublicProductUrl(parsed.productId, parsed.qrcodeId);
        let isSecurityCheckPassed = true;
        if (expectedQrUrl) {
            const expectedParsed = await resolveItemFromScan(expectedQrUrl);
            isSecurityCheckPassed = !!expectedParsed
                && String(expectedParsed.productId) === String(parsed.productId)
                && Number(expectedParsed.qrcodeId) === Number(parsed.qrcodeId);
        }

        // A security-check scan (expectedQrUrl set) that passes for a signed-in
        // user raises a "Product authenticated" notification for that user.
        const authUserIdRaw = req.body?.user_id;
        const authUserId = authUserIdRaw && mongoose.Types.ObjectId.isValid(String(authUserIdRaw))
            ? new mongoose.Types.ObjectId(String(authUserIdRaw))
            : null;
        if (expectedQrUrl && isSecurityCheckPassed && authUserId) {
            const productName = (payload as any)?.name || 'your product';
            createNotification({
                audience: 'user',
                recipient: { kind: 'User', id: authUserId },
                type: 'product_authenticated',
                level: 'success',
                title: 'Product Authenticated',
                message: `Your ${productName} was successfully authenticated.`,
                data: { productId: String(parsed.productId), qrcodeId: String(parsed.qrcodeId), productName }
            });
        }

        return res.status(200).json({
            status: 'success',
            data: payload,
            securityCheck: {
                isPassed: isSecurityCheckPassed,
                expectedQrUrl: expectedQrUrl || undefined,
                scannedQrUrl: scannedNormalizedUrl
            },
            type: 'Product'
        });
    } catch (error) {
        next(error);
    }
};