const User = require('../models/userModel');
const Company = require('../models/companyModel');
const Product = require('../models/productModel');
const ScanRecord = require('../models/scanRecordModel');
const AppError = require('../utils/appError');
const { buildUserResponse, claimHoldingsForUser, signJwt } = require('../utils/authShared');
const AuthController = require('./authController');

const normalizeUsername = (value: any) => (typeof value === 'string' ? value.trim() : '');

const findExistingNormalUserByName = async (name: string) => {
    if (!name) {
        return null;
    }
    return User.findOne({
        role: 'User',
        userType: { $in: ['client', 'agent'] },
        name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    });
};

/**
 * Admin-only endpoint that returns all users and companies.
 * Supports optional status filter: 'approved' | 'waiting'.
 * NOTE: Authentication/authorization is expected to be handled at a higher layer.
 */
exports.getAdminUserData = async (req: any, res: any, next: any) => {
    try {
        const status = req.query.status;

        const userFilter: any = {};
        if (status === 'approved') userFilter.isApproved = true;
        if (status === 'waiting') userFilter.isApproved = false;

        const users = await User.find(userFilter).sort({ isApproved: -1 });
        const companies = await Company.find().sort({ isVerified: -1 });

        // Per-company analytics: products uploaded, total scans of those products,
        // and how many distinct users scanned them.
        const productCounts = await Product.aggregate([
            { $match: { is_deleted: { $ne: true } } },
            { $group: { _id: '$company_id', count: { $sum: 1 } } }
        ]);
        const productCountMap: any = {};
        productCounts.forEach((p: any) => { if (p._id) productCountMap[String(p._id)] = p.count; });

        const scanCounts = await ScanRecord.aggregate([
            { $lookup: { from: 'products', localField: 'product_id', foreignField: '_id', as: 'p' } },
            { $unwind: '$p' },
            { $group: { _id: '$p.company_id', scans: { $sum: 1 }, users: { $addToSet: '$user_id' } } }
        ]);
        const scanCountMap: any = {};
        scanCounts.forEach((s: any) => {
            if (s._id) {
                scanCountMap[String(s._id)] = {
                    scans: s.scans,
                    uniqueScanners: (s.users || []).filter(Boolean).length
                };
            }
        });

        const companiesEnriched = companies.map((c: any) => {
            const obj = typeof c.toObject === 'function' ? c.toObject() : c;
            const id = String(obj._id);
            return {
                ...obj,
                productCount: productCountMap[id] || 0,
                scanCount: scanCountMap[id]?.scans || 0,
                uniqueScannerCount: scanCountMap[id]?.uniqueScanners || 0
            };
        });

        res.status(200).json({
            status: 'success',
            results: {
                users: users.length,
                companies: companies.length
            },
            data: {
                users,
                companies: companiesEnriched
            }
        });
    } catch (error) {
        next(error);
    }
};

exports.approveUser = async (req: any, res: any, next: any) => {
    try {
        const doc = await User.findByIdAndUpdate(
            req.params.id,
            { isApproved: true },
            { new: true, runValidators: true }
        );

        if (!doc) {
            return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        }

        res.status(200).json({
            status: 'success',
            data: {
                doc
            }
        });
    } catch (error) {
        next(error);
    }
};

exports.deleteUser = async (req: any, res: any, next: any) => {
    try {
        // The same full erasure as the app's "Delete account" (GDPR Art. 17,
        // 2026-12-17): saved items, requests and notifications go, scans and
        // transfers lose who and where.
        const mongoose = require('mongoose');
        if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
            return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        }
        const erased = await AuthController.eraseConsumer(new mongoose.Types.ObjectId(String(req.params.id)));
        if (!erased) {
            return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        }

        res.status(204).json({
            status: 'success',
            data: null
        });
    } catch (error) {
        next(error);
    }
};

exports.updateUser = async (req: any, res: any, next: any) => {
    try {
        const doc = await User.findByIdAndUpdate(req.params.id, req.body, {
            new: true,
            runValidators: true
        });

        if (!doc) {
            return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        }

        res.status(200).json({
            status: 'success',
            data: {
                doc
            }
        });
    } catch (error) {
        next(error);
    }
};

// @deprecated Password-based login. Superseded by passwordless auth
// (/auth/google, /auth/apple, /auth/otp/*) — kept mounted so already-installed
// app builds don't hard-break mid-rollout. Do not build new features on this.
// Mobile app login endpoint - uses User table
exports.login = async (req: any, res: any, next: any) => {
    try {
        const { name, password } = req.body;

        if (!name || !password) {
            return res.status(400).json({
                status: 'fail',
                message: 'Please provide name and password'
            });
        }

        // Find user in User collection (for mobile app users)
        const user = await User.findOne({ name, password });

        if (!user) {
            return res.status(401).json({
                status: 'fail',
                message: 'Invalid credentials'
            });
        }

        // Claim any products transferred to this user's email before they registered.
        await claimHoldingsForUser(user);

        // Generate JWT token
        const token = signJwt({ id: user._id, name: user.name, actorKind: 'User' });

        const userData = buildUserResponse(user);

        res.status(200).json({
            status: 'success',
            token,
            user: userData
        });
    } catch (error) {
        next(error);
    }
};

exports.checkUsername = async (req: any, res: any, next: any) => {
    try {
        const name = normalizeUsername(req.body?.name);

        if (!name) {
            return res.status(400).json({
                status: 'fail',
                message: 'Please provide username'
            });
        }

        const existingUser = await findExistingNormalUserByName(name);
        return res.status(200).json({
            status: 'success',
            exists: !!existingUser
        });
    } catch (error) {
        next(error);
    }
};

// @deprecated Password-based registration. Superseded by passwordless auth
// (/auth/google, /auth/apple, /auth/otp/* + /auth/profile/complete) — kept
// mounted so already-installed app builds don't hard-break mid-rollout.
// Mobile app register endpoint - uses User table
exports.register = async (req: any, res: any, next: any) => {
    try {
        const {
            name,
            email,
            password,
            userType = 'client',
            gender,
            age,
            country,
            firstName,
            lastName,
            addressStreet,
            addressCity,
            addressState,
            addressZipCode,
            addressCountry,
            phoneNumber,
            dateOfBirth
        } = req.body;

        const normalizedName = normalizeUsername(name);

        if (!normalizedName || !password) {
            return res.status(400).json({
                status: 'fail',
                message: 'Please provide username and password'
            });
        }

        if (userType === 'client') {
            if (!gender || !age || !country) {
                return res.status(400).json({
                    status: 'fail',
                    message: 'Client requires gender, age, and country'
                });
            }
        } else if (userType === 'agent') {
            if (!email || !firstName || !lastName || !addressStreet || !addressCity || !addressState || !addressZipCode || !addressCountry || !phoneNumber || !gender || !dateOfBirth) {
                return res.status(400).json({
                    status: 'fail',
                    message: 'Agent requires email, first name, last name, street, city, state, zip code, country, phone number, gender, and date of birth'
                });
            }
        } else {
            return res.status(400).json({
                status: 'fail',
                message: 'Invalid user type'
            });
        }

        const existingUserByName = await findExistingNormalUserByName(normalizedName);
        if (existingUserByName) {
            return res.status(400).json({
                status: 'fail',
                message: 'User with this name or email already exists'
            });
        }

        const duplicateQuery: any[] = [];
        if (email) {
            duplicateQuery.push({ email });
        }

        const existingUser = duplicateQuery.length
            ? await User.findOne({
                role: 'User',
                $or: duplicateQuery
            })
            : null;

        if (existingUser) {
            return res.status(400).json({
                status: 'fail',
                message: 'User with this name or email already exists'
            });
        }

        // Create new user in User collection (for mobile app)
        const newUser = await User.create({
            name: normalizedName,
            email,
            password,
            userType,
            gender,
            age,
            country,
            firstName,
            lastName,
            addressStreet,
            addressCity,
            addressState,
            addressZipCode,
            addressCountry,
            address: `${addressStreet}, ${addressCity}, ${addressState}, ${addressZipCode}, ${addressCountry}`,
            phoneNumber,
            dateOfBirth,
            role: 'User',
            isApproved: false,
            profileCompleted: true
        });

        // Claim any products transferred to this email while the receiver was unregistered.
        await claimHoldingsForUser(newUser);

        // Generate JWT token
        const token = signJwt({ id: newUser._id, name: newUser.name, actorKind: 'User' });

        const userData = buildUserResponse(newUser);

        res.status(201).json({
            status: 'success',
            token,
            user: userData,
            message: 'User registered successfully'
        });
    } catch (error) {
        next(error);
    }
};

// @deprecated Google OAuth login endpoint. Superseded by POST /auth/google.
// Delegates to the same verified-ID-token path — this endpoint used to trust
// a client-supplied Google *access* token via a raw, unauthenticated fetch to
// Google's userinfo endpoint (no audience/signature verification), which was
// a real vulnerability. It now requires the same `idToken` body field and
// verified-signature/audience check as /auth/google. Kept mounted only so
// already-installed app builds don't hard-break mid-rollout; clients should
// migrate to /auth/google.
exports.googleLogin = (req: any, res: any, next: any) => {
    // Best-effort compat: some older builds may post the token under
    // `accessToken`. Remapping the field name does not reintroduce the old
    // vulnerability — verifyIdToken() still cryptographically verifies the
    // value as a signed Google ID token and rejects anything else (including
    // a real OAuth access token, which isn't a JWT at all).
    if (!req.body.idToken && req.body.accessToken) {
        req.body.idToken = req.body.accessToken;
    }
    return AuthController.google(req, res, next);
};

// @deprecated Complete Google profile endpoint. Superseded by
// POST /auth/profile/complete (JWT-authenticated, works for Google/Apple/OTP
// signups alike). Kept mounted so already-installed app builds don't
// hard-break mid-rollout.
// Complete Google profile endpoint
exports.completeGoogleProfile = async (req: any, res: any, next: any) => {
    try {
        const { userId, userType, username, gender, age, country } = req.body;

        if (!userId) {
            return res.status(400).json({
                status: 'fail',
                message: 'User ID is required'
            });
        }

        const user = await User.findById(userId);

        if (!user) {
            return res.status(404).json({
                status: 'fail',
                message: 'User not found'
            });
        }

        if (!username || !gender || !age || !country) {
            return res.status(400).json({
                status: 'fail',
                message: 'Please provide username, gender, age, and country'
            });
        }

        user.name = username;
        user.userType = userType || 'client';
        user.gender = gender;
        user.age = age;
        user.country = country;
        user.profileCompleted = true;
        await user.save();

        // Generate new JWT token
        const token = signJwt({ id: user._id, name: user.name, actorKind: 'User' });

        const userData = buildUserResponse(user);

        res.status(200).json({
            status: 'success',
            token,
            user: userData,
            message: 'Profile completed successfully'
        });
    } catch (error) {
        next(error);
    }
};

// Update profile endpoint for mobile app profile edit page
// ---- "Size and style" (client 2026-12-24): optional, their own only ----
const STYLE_LISTS = ['category', 'colour', 'material', 'style', 'budget'];
const BODY_TYPES = ['slim', 'regular', 'full', 'plus'];
const cleanStyle = (b: any) => {
    const out: any = {};
    STYLE_LISTS.forEach((k) => {
        const l = (Array.isArray(b?.[k]) ? b[k] : []).map((x: any) => String(x).toLowerCase().trim()).filter((x: string) => /^[\w .&-]{1,40}$/.test(x));
        if (l.length) out[k] = [...new Set(l)].slice(0, 40);
    });
    if (b?.note) out.note = String(b.note).slice(0, 300);
    if (Number(b?.maxPrice) > 0) out.maxPrice = Number(b.maxPrice);
    if (BODY_TYPES.includes(b?.bodyType)) out.bodyType = b.bodyType;
    ['height', 'sizeTop', 'sizeBottom', 'shoe'].forEach((k) => { if (b?.[k] && /^[\w .–-]{1,12}$/.test(String(b[k]))) out[k] = String(b[k]); });
    return out;
};

// GET /user/my-style
exports.getMyStyle = async (req: any, res: any, next: any) => {
    try {
        if (req.user?.actorKind !== 'User') return res.status(200).json({ status: 'success', data: null });
        const user = await User.findById(req.user.id).select('style').lean();
        return res.status(200).json({ status: 'success', data: user?.style || null });
    } catch (error) {
        next(error);
    }
};

// PUT /user/my-style
exports.saveMyStyle = async (req: any, res: any, next: any) => {
    try {
        if (req.user?.actorKind !== 'User') return res.status(403).json({ status: 'fail', message: 'Only app users have a size and style.' });
        const style = cleanStyle(req.body);
        const user = await User.findByIdAndUpdate(req.user.id, Object.keys(style).length ? { $set: { style: { ...style, updatedAt: new Date() } } } : { $unset: { style: '' } }, { new: true }).select('style').lean();
        if (!user) return res.status(404).json({ status: 'fail', message: 'Your account could not be found.' });
        return res.status(200).json({ status: 'success', data: user.style || null });
    } catch (error) {
        next(error);
    }
};

exports.updateProfile = async (req: any, res: any, next: any) => {
    try {
        const { userType } = req.body;
        const updateData: any = {};

        if (!userType || !['client', 'agent'].includes(userType)) {
            return res.status(400).json({
                status: 'fail',
                message: 'Invalid user type'
            });
        }

        if (userType === 'client') {
            // GDPR data minimization: consumers edit only nickname / gender /
            // birthYear / country (+ optional avatar). `name` (the email-prefix
            // default) and password are never collected here.
            const { nickname, gender, birthYear, country, avatar } = req.body;
            const birthYearStr = birthYear != null ? String(birthYear) : '';
            // Gender optional (GDPR data minimisation, 2026-12-17).
            if (!country || !/^\d{4}$/.test(birthYearStr)) {
                return res.status(400).json({
                    status: 'fail',
                    message: 'Client requires birthYear (4-digit year) and country'
                });
            }
            // 16 or over (Terms; GDPR Art. 8, EU audit 2026-12-24).
            if (Number(birthYearStr) > new Date().getFullYear() - 16) {
                return res.status(400).json({ status: 'fail', message: 'The app is for people aged 16 or over.' });
            }
            updateData.nickname = String(nickname || '').trim(); // may be blank (client 2026-12-08)
            updateData.gender = ['male', 'female', 'other'].includes(gender) ? gender : undefined;
            updateData.birthYear = Number(birthYearStr);
            updateData.country = country;
            if (typeof avatar === 'string' && avatar.trim()) {
                updateData.avatar = avatar.trim();
            }
            updateData.age = undefined;
            updateData.firstName = undefined;
            updateData.lastName = undefined;
            updateData.address = undefined;
            updateData.addressStreet = undefined;
            updateData.addressCity = undefined;
            updateData.addressState = undefined;
            updateData.addressZipCode = undefined;
            updateData.addressCountry = undefined;
            updateData.phoneNumber = undefined;
            updateData.dateOfBirth = undefined;
        } else {
            const {
                name,
                email,
                firstName,
                lastName,
                addressStreet,
                addressCity,
                addressState,
                addressZipCode,
                addressCountry,
                phoneNumber,
                gender,
                dateOfBirth,
                password
            } = req.body;
            if (!name || !email || !firstName || !lastName || !addressStreet || !addressCity || !addressState || !addressZipCode || !addressCountry || !phoneNumber || !gender || !dateOfBirth) {
                return res.status(400).json({
                    status: 'fail',
                    message: 'Agent requires username, email, first name, last name, street, city, state, zip code, country, phone number, gender, and date of birth'
                });
            }
            updateData.name = name;
            updateData.email = email;
            updateData.firstName = firstName;
            updateData.lastName = lastName;
            updateData.addressStreet = addressStreet;
            updateData.addressCity = addressCity;
            updateData.addressState = addressState;
            updateData.addressZipCode = addressZipCode;
            updateData.addressCountry = addressCountry;
            updateData.address = `${addressStreet}, ${addressCity}, ${addressState}, ${addressZipCode}, ${addressCountry}`;
            updateData.phoneNumber = phoneNumber;
            updateData.gender = gender;
            updateData.dateOfBirth = dateOfBirth;
            if (password) {
                updateData.password = password;
            }
            updateData.age = undefined;
            updateData.country = undefined;
        }

        updateData.userType = userType;
        updateData.profileCompleted = true;

        const user = await User.findByIdAndUpdate(req.params.id, updateData, {
            new: true,
            runValidators: true
        });

        if (!user) {
            return res.status(404).json({
                status: 'fail',
                message: 'User not found'
            });
        }

        const token = signJwt({ id: user._id, name: user.name, actorKind: 'User' });

        res.status(200).json({
            status: 'success',
            token,
            user: buildUserResponse(user),
            message: 'Profile updated successfully'
        });
    } catch (error) {
        next(error);
    }
};

// GET /user/:id/export (super admin) — a copy of everything Yometel holds
// about one consumer, as JSON, for a GDPR access or portability request
// (Art. 15 and 20, 2026-12-17). Secrets (passwords, codes, tokens) are left out.
exports.exportUser = async (req: any, res: any, next: any) => {
    try {
        const mongoose = require('mongoose');
        if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
            return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        }
        const oid = new mongoose.Types.ObjectId(String(req.params.id));
        const user = await User.findById(oid).lean();
        if (!user) return next(new AppError(404, 'fail', 'No user found with that id'), req, res, next);
        const SECRET = /password|otp|token|secret|hash|salt|code_?hash|verification/i;
        const clean = (v: any): any => {
            if (Array.isArray(v)) return v.map(clean);
            if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof mongoose.Types.ObjectId)) {
                const out: any = {};
                Object.keys(v).forEach((k) => { if (!SECRET.test(k) && k !== '__v') out[k] = clean(v[k]); });
                return out;
            }
            return v;
        };
        const find = (model: string, filter: any) => require(`../models/${model}`).find(filter).lean().catch(() => []);
        const byUser = { user_id: oid };
        const OwnershipTransfer = require('../models/ownershipTransferModel');
        const [album, cart, followedBrands, reactions, purchases, serviceRequests, notifications, holdings, scans, transfers] = await Promise.all([
            find('albumItemModel', byUser), find('cartItemModel', byUser), find('followedBrandModel', byUser),
            find('productReactionModel', byUser), find('purchaseHistoryModel', byUser), find('circularRequestModel', byUser),
            find('notificationModel', { 'recipient.kind': 'User', 'recipient.id': oid }),
            find('productHoldingModel', { 'owner.kind': 'User', 'owner.id': oid }),
            find('scanRecordModel', byUser),
            OwnershipTransfer.find({ $or: [{ 'from_owner.kind': 'User', 'from_owner.id': oid }, { 'to_owner.kind': 'User', 'to_owner.id': oid }] }).lean().catch(() => []),
        ]);
        const data = clean({
            exportedAt: new Date().toISOString(),
            controller: 'Yometel Co., Ltd.',
            account: user,
            scans, favouritesAndReactions: reactions, album, cart, followedBrands, purchases,
            serviceRequests, ownedProducts: holdings, ownershipTransfers: transfers, notifications,
        });
        const name = String(user.name || user.email || 'consumer').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40);
        res.setHeader('Content-Disposition', `attachment; filename="yometel-data-${name}.json"`);
        res.status(200).json(data);
    } catch (error) {
        next(error);
    }
};
