// Live updates for rentals and second life (client 2026-12-21): whenever a
// rental, a rental piece, a cleaning batch, a recycling bag, a second-life
// request or a consumer's credit changes, every open screen that shows it
// (the consumer's app, the staff app, the admin panel) hears 'live:update'
// on the socket it already keeps for notifications and reloads, with no
// page reload.
//
// Rooms (see notificationController.attachNotificationSockets):
//   n:Company:<id>  the admin panel of that company
//   co:<id>         the company's staff in the app
//   n:User:<id>     the consumer
//   sr:all          the super admin (every company)

const io = () => {
    // @ts-ignore
    return global.io || null;
};

// Several changes in a row (a return closes a rental and moves its pieces)
// reach each screen as one message.
const pending = new Map<string, any>();
const send = (room: string, area: string) => {
    const key = `${room}|${area}`;
    if (pending.has(key)) return;
    pending.set(key, setTimeout(() => {
        pending.delete(key);
        try {
            const server = io();
            if (server) server.to(room).emit('live:update', { area, at: Date.now() });
        } catch (e) { /* sockets are optional */ }
    }, 250));
};

/** Tell every screen that shows these documents that they changed. */
const pushLive = (area: string, docs: any[]) => {
    try {
        if (!io()) return;
        const companies = new Set<string>();
        const users = new Set<string>();
        (docs || []).forEach((d: any) => {
            if (d?.company_id) companies.add(String(d.company_id?._id || d.company_id));
            if (d?.user_id) users.add(String(d.user_id?._id || d.user_id));
        });
        companies.forEach((c) => { send(`n:Company:${c}`, area); send(`co:${c}`, area); });
        users.forEach((u) => send(`n:User:${u}`, area));
        if (companies.size || users.size) send('sr:all', area);
    } catch (e) { /* sockets are optional */ }
};

const QUERY_OPS = ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndRemove'];

/** Hooks on a schema so that every write to it is pushed live. */
const attachLive = (schema: any, area: string) => {
    schema.post('save', (doc: any) => pushLive(area, [doc]));
    schema.post('insertMany', (docs: any) => pushLive(area, Array.isArray(docs) ? docs : [docs]));
    QUERY_OPS.forEach((op) => {
        // Who the documents belong to, read before the change (afterwards the
        // filter may no longer match them).
        schema.pre(op, { document: false, query: true }, async function (this: any) {
            try {
                const filter = this.getFilter ? this.getFilter() : this.getQuery();
                this._liveDocs = await this.model.find(filter).select('company_id user_id').limit(200).lean();
            } catch (e) { this._liveDocs = []; }
        });
        schema.post(op, { document: false, query: true }, function (this: any) {
            pushLive(area, this._liveDocs || []);
        });
    });
};

module.exports = { pushLive, attachLive };
