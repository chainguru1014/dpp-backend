const mongoose = require('mongoose');
const Notification = require('../models/notificationModel');

const toObjectIdIfValid = (value: any) => {
    if (!value) return null;
    const str = String(value);
    return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
};

// ----- Live unread counts over socket.io (2026-12-02) -----
// The app and the admin site no longer poll /unread-count: each connects a
// socket with its sign-in token and who it reads for, joins the room
// "n:<kind>:<id>", gets its count at once, and a new count whenever a
// notification for it is created, read or removed.
const jwt = require('jsonwebtoken');
const KINDS = ['User', 'Company'];
const roomOf = (kind: string, id: any) => `n:${kind}:${String(id)}`;
const io = () => {
    // @ts-ignore
    return global.io || null;
};

const countFor = async (kind: string, recipientObjId: any) => {
    const query = buildReaderQuery(kind, recipientObjId);
    if (!query) return 0;
    return Notification.countDocuments({ ...query, readBy: { $ne: recipientObjId } });
};

/** Send the reader's unread count to their open sockets (if any). */
const pushCount = async (kind: string, id: any) => {
    try {
        const server = io();
        const objId = toObjectIdIfValid(id);
        if (!server || !objId) return;
        const room = roomOf(kind, objId);
        if (!server.sockets.adapter.rooms.get(room)?.size) return;
        server.to(room).emit('notifications:count', { count: await countFor(kind, objId) });
    } catch (e) { /* sockets are optional */ }
};
// The cart's count rides the same socket (2026-12-04): products in the
// cart (one product added twice counts once, as the Cart page counts them),
// sent on connect and after every add or remove, so the app never asks
// /engagement/cart just for the number.
const cartCountFor = async (userObjId: any) => {
    const CartItem = require('../models/cartItemModel');
    const Product = require('../models/productModel');
    const ids = await CartItem.distinct('product_id', { user_id: userObjId });
    // Hidden products are not on the Cart page, so not in its number either.
    return ids.length ? Product.countDocuments({ _id: { $in: ids }, is_deleted: { $ne: true } }) : 0;
};
/** Send an app user's cart count to their open sockets (if any). */
const pushCartCount = async (userId: any) => {
    try {
        const server = io();
        const objId = toObjectIdIfValid(userId);
        if (!server || !objId) return;
        const room = roomOf('User', objId);
        if (!server.sockets.adapter.rooms.get(room)?.size) return;
        server.to(room).emit('cart:count', { count: await cartCountFor(objId) });
    } catch (e) { /* sockets are optional */ }
};

/** Every connected app user (a broadcast was added, changed or removed). */
const pushAllUsers = async () => {
    try {
        const server = io();
        if (!server) return;
        const rooms = [...server.sockets.adapter.rooms.keys()].filter((r: string) => r.startsWith('n:User:'));
        await Promise.all(rooms.map((r: string) => pushCount('User', r.slice('n:User:'.length))));
    } catch (e) { /* sockets are optional */ }
};
/** After a notification for `recipient` (or a broadcast) changed. */
const pushFor = (doc: any) => {
    if (doc?.audience === 'all_users') return pushAllUsers();
    const id = doc?.recipient?.id;
    if (!id) return Promise.resolve();
    return Promise.all(KINDS.map((k) => pushCount(k, id)));
};

/**
 * Called once from server.ts with the socket.io server. A socket that sends
 * { token, recipientId, recipientKind } in its handshake `auth` (a valid
 * sign-in token) joins its reader's room and gets the count straight away.
 */
const attachNotificationSockets = (server: any) => {
    server.on('connection', async (socket: any) => {
        try {
            const auth = socket.handshake?.auth || {};
            const recipientObjId = toObjectIdIfValid(auth.recipientId);
            const kind = KINDS.includes(auth.recipientKind) ? auth.recipientKind : 'User';
            if (!auth.token || !recipientObjId || !process.env.JWT_SECRET) return;
            try {
                jwt.verify(String(auth.token), process.env.JWT_SECRET);
            } catch (e) {
                socket.emit('notifications:error', { message: 'Please sign in again.' });
                return;
            }
            socket.join(roomOf(kind, recipientObjId));
            // The admin panel and the company's staff in the app hear their
            // company's rentals and second life (utils/live, 2026-12-21):
            // the room of the company whose records they work on, which for
            // a company with no products of its own is the sample house.
            try {
                let companyId: any = null;
                if (kind === 'Company') companyId = recipientObjId;
                else {
                    const Employee = require('../models/employeeModel');
                    const e = await Employee.findById(recipientObjId).select('company_id').lean();
                    companyId = e?.company_id || null;
                }
                if (companyId) {
                    socket.join(`co:${String(companyId)}`);
                    const house = await require('../utils/rentalDemo').demoHouseFor(companyId);
                    if (house && String(house) !== String(companyId)) socket.join(`co:${String(house)}`);
                }
            } catch (e) { /* only their own room */ }
            // The super admin also hears every company's service requests.
            if (kind === 'Company') {
                try {
                    const Company = require('../models/companyModel');
                    const c = await Company.findById(recipientObjId).select('role name').lean();
                    if (c && (c.role === 'super' || c.role === 'admin' || c.name === 'admin')) socket.join('sr:all');
                } catch (e) { /* only the live list */ }
            }
            socket.emit('notifications:count', { count: await countFor(kind, recipientObjId) });
            if (kind === 'User') socket.emit('cart:count', { count: await cartCountFor(recipientObjId) });
        } catch (e) {
            console.error('notification socket:', e);
        }
    });
};

/** A service request was sent, answered or cancelled (client 2026-12-09:
 *  live, as notifications): the brand's and the consumer's open screens
 *  reload it at once. */
const pushServiceRequest = (doc: any) => {
    try {
        const server = io();
        if (!server || !doc) return;
        const payload = { id: String(doc._id), ref: doc.ref, status: doc.status, kind: doc.kind, productId: String(doc.product_id || '') };
        if (doc.company_id) server.to(roomOf('Company', doc.company_id)).emit('service-request', payload);
        if (doc.user_id) server.to(roomOf('User', doc.user_id)).emit('service-request', payload);
        server.to('sr:all').emit('service-request', payload);
    } catch (e) { /* sockets are optional */ }
};

/**
 * Internal helper used by other controllers (e.g. transfers) to raise a
 * targeted notification. Never throws — notification failures must not break
 * the primary action.
 */
const createNotification = async (opts: any) => {
    try {
        const doc = await Notification.create({
            audience: opts.audience || 'user',
            recipient: opts.recipient || {},
            type: opts.type || 'system',
            level: opts.level || 'info',
            title: opts.title || '',
            message: opts.message || '',
            data: opts.data || {},
            createdBy: opts.createdBy || {}
        });
        pushFor(doc);
        return doc;
    } catch (err) {
        console.error('createNotification failed:', err);
        return null;
    }
};

/** Build the query selecting the notifications a given reader should see. */
const buildReaderQuery = (recipientKind: string, recipientObjId: any) => {
    const or: any[] = [];
    if (recipientObjId) {
        or.push({ 'recipient.id': recipientObjId });
    }
    // App users (kind User) also receive broadcast system notifications.
    if (recipientKind === 'User') {
        or.push({ audience: 'all_users', is_active: true });
    }
    if (!or.length) return null;
    return { is_deleted: false, $or: or };
};

/**
 * GET /notification?recipient_kind=User|Company&recipient_id=...&limit=
 * Returns the reader's notifications (targeted + broadcasts for app users),
 * each annotated with a `read` flag, plus the unread count.
 */
exports.list = async (req: any, res: any, next: any) => {
    try {
        const recipientKind = req.query?.recipient_kind;
        const recipientObjId = toObjectIdIfValid(req.query?.recipient_id);
        const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit) || 50));

        const query = buildReaderQuery(recipientKind, recipientObjId);
        if (!query) {
            return res.status(200).json({ status: 'success', data: [], unreadCount: 0 });
        }

        const docs = await Notification.find(query).sort({ createdAt: -1 }).limit(limit).lean();
        const data = docs.map((d: any) => ({
            ...d,
            read: Array.isArray(d.readBy) && d.readBy.some((id: any) => String(id) === String(recipientObjId))
        }));
        const unreadCount = data.filter((d: any) => !d.read).length;

        return res.status(200).json({ status: 'success', data, unreadCount });
    } catch (error) {
        next(error);
    }
};

/** GET /notification/unread-count — lightweight count for badge polling. */
exports.unreadCount = async (req: any, res: any, next: any) => {
    try {
        const recipientKind = req.query?.recipient_kind;
        const recipientObjId = toObjectIdIfValid(req.query?.recipient_id);
        const query = buildReaderQuery(recipientKind, recipientObjId);
        if (!query) {
            return res.status(200).json({ status: 'success', count: 0 });
        }
        const count = await countFor(recipientKind, recipientObjId);
        return res.status(200).json({ status: 'success', count });
    } catch (error) {
        next(error);
    }
};

/** POST /notification/:id/read { recipient_id } — mark a single notification read. */
exports.markRead = async (req: any, res: any, next: any) => {
    try {
        const notifObjId = toObjectIdIfValid(req.params?.id);
        const recipientObjId = toObjectIdIfValid(req.body?.recipient_id);
        if (!notifObjId || !recipientObjId) {
            return res.status(400).json({ status: 'fail', message: 'id and recipient_id are required' });
        }
        await Notification.updateOne({ _id: notifObjId }, { $addToSet: { readBy: recipientObjId } });
        KINDS.forEach((k) => pushCount(k, recipientObjId));
        return res.status(200).json({ status: 'success' });
    } catch (error) {
        next(error);
    }
};

/** POST /notification/read-all { recipient_kind, recipient_id } — mark all read. */
exports.markAllRead = async (req: any, res: any, next: any) => {
    try {
        const recipientKind = req.body?.recipient_kind;
        const recipientObjId = toObjectIdIfValid(req.body?.recipient_id);
        const query = buildReaderQuery(recipientKind, recipientObjId);
        if (!query) {
            return res.status(400).json({ status: 'fail', message: 'recipient_id is required' });
        }
        await Notification.updateMany(query, { $addToSet: { readBy: recipientObjId } });
        pushCount(recipientKind, recipientObjId);
        return res.status(200).json({ status: 'success' });
    } catch (error) {
        next(error);
    }
};

// ----- System notification management (super admin) -----

/**
 * GET /notification/system — list system (broadcast) notifications for the
 * management page, including inactive ones. Supports basic pagination.
 */
exports.systemList = async (req: any, res: any, next: any) => {
    try {
        const page = Math.max(1, parseInt(req.query?.page) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit) || 20));
        const filter: any = { audience: 'all_users', is_deleted: false };

        const [docs, total] = await Promise.all([
            Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Notification.countDocuments(filter)
        ]);
        const data = docs.map((d: any) => ({ ...d, readCount: Array.isArray(d.readBy) ? d.readBy.length : 0 }));
        return res.status(200).json({ status: 'success', data, total, page, limit });
    } catch (error) {
        next(error);
    }
};

/** POST /notification/system — create a broadcast notification for app users. */
exports.createSystem = async (req: any, res: any, next: any) => {
    try {
        const title = String(req.body?.title || '').trim();
        const message = String(req.body?.message || '').trim();
        const level = ['info', 'success', 'warning', 'critical'].includes(req.body?.level) ? req.body.level : 'info';
        const isActive = req.body?.is_active !== false;
        if (!title || !message) {
            return res.status(400).json({ status: 'fail', message: 'title and message are required' });
        }
        const createdBy = {
            kind: req.body?.createdBy?.kind || 'Company',
            id: toObjectIdIfValid(req.body?.createdBy?.id),
            name: req.body?.createdBy?.name || ''
        };
        const images = Array.isArray(req.body?.images)
            ? req.body.images.filter((x: any) => typeof x === 'string' && x.trim()).map((x: any) => x.trim())
            : [];
        const doc = await Notification.create({
            audience: 'all_users',
            type: 'system',
            level,
            title,
            message,
            images,
            is_active: isActive,
            createdBy
        });
        pushAllUsers();
        return res.status(201).json({ status: 'success', data: doc });
    } catch (error) {
        next(error);
    }
};

/** PUT /notification/system/:id — edit title/message/level/active state. */
exports.updateSystem = async (req: any, res: any, next: any) => {
    try {
        const notifObjId = toObjectIdIfValid(req.params?.id);
        if (!notifObjId) {
            return res.status(400).json({ status: 'fail', message: 'Invalid id' });
        }
        const update: any = {};
        if (typeof req.body?.title === 'string') update.title = req.body.title.trim();
        if (typeof req.body?.message === 'string') update.message = req.body.message.trim();
        if (['info', 'success', 'warning', 'critical'].includes(req.body?.level)) update.level = req.body.level;
        if (typeof req.body?.is_active === 'boolean') update.is_active = req.body.is_active;
        if (Array.isArray(req.body?.images)) {
            update.images = req.body.images.filter((x: any) => typeof x === 'string' && x.trim()).map((x: any) => x.trim());
        }

        const doc = await Notification.findOneAndUpdate(
            { _id: notifObjId, audience: 'all_users', is_deleted: false },
            { $set: update },
            { new: true }
        );
        if (!doc) {
            return res.status(404).json({ status: 'fail', message: 'Notification not found' });
        }
        pushAllUsers();
        return res.status(200).json({ status: 'success', data: doc });
    } catch (error) {
        next(error);
    }
};

/** DELETE /notification/system/:id — soft delete. */
exports.removeSystem = async (req: any, res: any, next: any) => {
    try {
        const notifObjId = toObjectIdIfValid(req.params?.id);
        if (!notifObjId) {
            return res.status(400).json({ status: 'fail', message: 'Invalid id' });
        }
        const doc = await Notification.findOneAndUpdate(
            { _id: notifObjId, audience: 'all_users' },
            { $set: { is_deleted: true } },
            { new: true }
        );
        if (!doc) {
            return res.status(404).json({ status: 'fail', message: 'Notification not found' });
        }
        pushAllUsers();
        return res.status(200).json({ status: 'success' });
    } catch (error) {
        next(error);
    }
};

exports.createNotification = createNotification;
exports.attachNotificationSockets = attachNotificationSockets;
exports.pushCartCount = pushCartCount;
exports.pushServiceRequest = pushServiceRequest;
