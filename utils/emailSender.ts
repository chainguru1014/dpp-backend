// Who is sending a "share by email" (client 2026-12-16): the signed-in
// account (consumer, staff member or company), so the email can end with
// "Sent by <name> (<email>)" and replies go back to that person.
const senderOf = async (req: any): Promise<{ name: string; email: string }> => {
    const kind = req.user?.actorKind;
    const id = req.user?.id;
    let doc: any = null;
    try {
        if (kind === 'Employee') doc = await require('../models/employeeModel').findById(id).select('name email').lean();
        else if (kind === 'Company') doc = await require('../models/companyModel').findById(id).select('name email').lean();
        else doc = await require('../models/userModel').findById(id).select('name nickname email firstName lastName').lean();
    } catch (e) {
        doc = null;
    }
    const full = [doc?.firstName, doc?.lastName].filter(Boolean).join(' ');
    // Consumers go by their nickname (never asked for a real name).
    const name = String(doc?.nickname || doc?.name || full || req.user?.name || '').trim();
    const email = String(doc?.email || '').trim();
    return { name, email };
};

// The closing line: "Sent by Anna Weber (anna@example.com)". `label` is the
// app's own words for "Sent by" in the shopper's language.
const senderLine = (sender: { name: string; email: string }, label?: any) => {
    if (!sender.email && !sender.name) return '';
    const words = String(label || '').trim().slice(0, 40) || 'Sent by';
    if (sender.name && sender.email && sender.name !== sender.email) return `${words} ${sender.name} (${sender.email})`;
    return `${words} ${sender.email || sender.name}`;
};

module.exports = { senderOf, senderLine };
