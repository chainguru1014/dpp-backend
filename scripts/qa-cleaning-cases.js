/*
 * QA test cases for the cleaning-batch flow (QA guide R11), on the Maison
 * Aurèle sample house (staff app test@aurele-demo.example, admin panel
 * "Company Supervisor"). Run it again at any time to put every case back
 * to its start, with today's dates:
 *
 *   cd ~/apps/backend && node scripts/qa-cleaning-cases.js
 *
 * A  3 pieces on the Milano cleaning rail, waiting for a batch
 * B  CB-901: a batch for Atelier Pulito, picked up today, not sent yet
 * C  CB-902: a batch at Atelier Pulito, due back today
 * D  CB-903: a batch at Atelier Pulito with one piece the cleaner kept
 * E  batches other tests made but never sent are cleared, so only these show
 *
 * Only these pieces and batches change; nothing else is touched.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { MongoClient, ObjectId } = require('mongodb');

const COMPANY = new ObjectId('6b1824423cfc7ed0345ea110'); // Maison Aurèle (admin@aurele-demo.example)
const HOME = 'Milano Boutique';
const PARTNER = 'Atelier Pulito, Milano';
const CASES = {
    A: ['MA-BC-004', 'MA-CD-004', 'MA-TC-004'],
    B: ['MA-BC-006', 'MA-CD-006', 'MA-TC-006'],
    C: ['MA-BC-002', 'MA-CD-002', 'MA-TC-002', 'MA-DB-004'],
    D: ['MA-NS-004', 'MA-WS-006', 'MA-NS-006'],
};
const SPOT = { 'MA-BC-004': 'Rail A-01', 'MA-CD-004': 'Rail A-01', 'MA-TC-004': 'Rail A-01', 'MA-BC-006': 'Rail A-03', 'MA-CD-006': 'Rail A-03', 'MA-TC-006': 'Rail A-03', 'MA-BC-002': 'Rail A-02', 'MA-CD-002': 'Rail A-02', 'MA-TC-002': 'Rail A-02', 'MA-DB-004': 'Rail A-01', 'MA-NS-004': 'Rail A-01', 'MA-WS-006': 'Rail A-03', 'MA-NS-006': 'Rail A-03' };
const REFS = ['CB-901', 'CB-902', 'CB-903'];
const DAY = 86400000;
const at = (days, hour) => { const d = new Date(); d.setHours(hour, 0, 0, 0); return new Date(d.getTime() + days * DAY); };

(async () => {
    const c = await MongoClient.connect(process.env.DATABASE, { useUnifiedTopology: true });
    const db = c.db();
    const units = db.collection('rentalunits');
    const batches = db.collection('cleaningbatches');
    const all = Object.values(CASES).flat();
    const found = await units.find({ company_id: COMPANY, code: { $in: all } }).toArray();
    if (found.length !== all.length) throw new Error(`Pieces missing: ${all.filter((x) => !found.find((u) => u.code === x)).join(', ')}`);
    const busy = found.filter((u) => u.rental_id || ['on_rent', 'reserved', 'on_the_way', 'retired'].includes(u.status));
    // A piece someone has since rented stays theirs: stop, change the codes.
    if (busy.length) throw new Error(`In a rental or retired, not changed: ${busy.map((u) => `${u.code} (${u.status})`).join(', ')}`);
    const byCode = Object.fromEntries(found.map((u) => [u.code, u]));
    const now = new Date();
    const note = (code, text, place, days, hour) => ({ text, place, by: 'C. Conti', ref: '', at: at(days, hour) });

    // Start again: the old QA batches go, every piece back on its rail.
    await batches.deleteMany({ company_id: COMPANY, ref: { $in: REFS } });
    // Batches a tester made from these pieces (case A) lose them; an empty
    // one goes.
    const made = await batches.find({ company_id: COMPANY, 'items.code': { $in: all } }).toArray();
    for (const m of made) {
        // Finished history (a piece that came back) stays as it is.
        const keep = m.items.filter((i) => !all.includes(i.code) || i.result === 'back');
        if (keep.length === m.items.length) continue;
        if (keep.length) await batches.updateOne({ _id: m._id }, { $set: { items: keep } });
        else await batches.deleteOne({ _id: m._id });
        console.log(keep.length ? `${m.ref}: case pieces taken out` : `${m.ref}: removed (made from the case pieces)`);
    }
    await units.updateMany({ company_id: COMPANY, code: { $in: all } }, { $set: { status: 'available', place: HOME, batch_id: null, condition: 'Very good' } });
    // E: what earlier test runs left (2026-12-24): batches made but never
    // sent, and pieces back from a rental still waiting for a batch, so the
    // Cleaning list shows only the four cases. Their pieces are clean again.
    const left = await batches.find({ company_id: COMPANY, ref: { $nin: REFS }, status: 'to_send' }).toArray();
    for (const m of left) {
        await units.updateMany({ _id: { $in: m.items.map((i) => i.unit_id) }, batch_id: m._id, rental_id: null }, { $set: { status: 'available', place: HOME, spot: '', batch_id: null } });
        await batches.deleteOne({ _id: m._id });
    }
    const rail = await units.updateMany({ company_id: COMPANY, code: { $nin: all }, status: 'cleaning', batch_id: null, rental_id: null }, { $set: { status: 'available', spot: '' } });
    if (left.length || rail.modifiedCount) console.log(`Cleared: ${left.map((m) => m.ref).join(', ') || 'no batches'}; ${rail.modifiedCount} pieces off the cleaning rail`);

    const item = (code, extra = {}) => {
        const u = byCode[code];
        return { unit_id: u._id, code, productName: u.productName, image: u.image, size: u.size, reason: 'Cleaning', result: null, resultNote: '', cleanerSays: '', decision: '', scannedAt: null, scannedBy: '', ...extra };
    };
    const batch = (ref, status, items, sentDays, backDays) => ({
        ref, company_id: COMPANY, kind: 'cleaning', partner: PARTNER, from: HOME,
        pickupAt: sentDays == null ? at(0, 15) : at(sentDays, 15), backBy: at(backDays, 18), note: 'QA test case',
        status, sentAt: sentDays == null ? null : at(sentDays, 15), sentBy: sentDays == null ? '' : 'C. Conti',
        completedAt: null, costEach: 19, items, demo: false, createdAt: now, updatedAt: now, __v: 0,
    });

    // A: on the cleaning rail after their return check, no batch yet.
    for (const code of CASES.A) {
        await units.updateOne({ _id: byCode[code]._id }, { $set: { status: 'cleaning', spot: 'Cleaning rail' }, $push: { history: note(code, 'Return check done, to cleaning', HOME, 0, 9) } });
    }
    // B: CB-901, made this morning, the partner picks it up at 15:00 today.
    const b = await batches.insertOne(batch('CB-901', 'to_send', CASES.B.map((x) => item(x)), null, 3));
    for (const code of CASES.B) await units.updateOne({ _id: byCode[code]._id }, { $set: { status: 'cleaning', spot: 'Cleaning rail', batch_id: b.insertedId } });
    // C: CB-902, sent two days ago, due back today.
    const cb = await batches.insertOne(batch('CB-902', 'sent', CASES.C.map((x) => item(x)), -2, 0));
    for (const code of CASES.C) await units.updateOne({ _id: byCode[code]._id }, { $set: { status: 'cleaning', place: PARTNER, spot: '', batch_id: cb.insertedId }, $push: { history: note(code, 'Sent to the cleaner', PARTNER, -2, 15) } });
    // D: CB-903, sent three days ago; one piece back, one kept by the
    // cleaner (a stain), one still to come.
    const [back, kept, open] = CASES.D;
    const d = await batches.insertOne(batch('CB-903', 'sent', [
        item(back, { result: 'back', scannedAt: at(-1, 11), scannedBy: 'C. Conti' }),
        item(kept, { result: 'not_back', cleanerSays: 'Stain treatment takes longer', resultNote: 'Red wine on the left sleeve' }),
        item(open),
    ], -3, -1));
    await units.updateOne({ _id: byCode[back]._id }, { $set: { status: 'available', place: HOME, spot: SPOT[back], batch_id: null } });
    for (const code of [kept, open]) await units.updateOne({ _id: byCode[code]._id }, { $set: { status: 'cleaning', place: PARTNER, spot: '', batch_id: d.insertedId }, $push: { history: note(code, 'Sent to the cleaner', PARTNER, -3, 15) } });

    console.log('Ready:');
    console.log('  A  waiting for a batch:', CASES.A.join(', '));
    console.log('  B  CB-901 to send today:', CASES.B.join(', '));
    console.log('  C  CB-902 due back today:', CASES.C.join(', '));
    console.log(`  D  CB-903: ${back} back, ${kept} kept by the cleaner, ${open} still out`);
    await c.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
