// Speed (2026-12-11): `.lean()` reads plain objects, several times faster
// than full mongoose documents, but plain objects lack the schema defaults
// a full document fills in for fields older records never stored (e.g.
// identifier_printed_amounts.gs1dl). This puts those same fixed defaults
// in, so a lean answer is the same as the full document's JSON.
// Defaults made by a function (e.g. Date.now) are left out: they would
// differ on every read anyway.

const copy = (v: any) => (Array.isArray(v) ? [...v] : v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

const fillDefaults = (doc: any, schema: any) => {
    if (!doc || typeof doc !== 'object' || !schema) return doc;
    schema.eachPath((path: string, type: any) => {
        if (path === '_id' || path === '__v') return;
        const parts = path.split('.');
        let o = doc;
        for (let i = 0; i < parts.length - 1; i += 1) {
            if (o[parts[i]] === undefined) {
                if (type.defaultValue === undefined || typeof type.defaultValue === 'function') return;
                o[parts[i]] = {};
            }
            o = o[parts[i]];
            if (!o || typeof o !== 'object' || Array.isArray(o)) return;
        }
        const last = parts[parts.length - 1];
        const value = o[last];
        // Arrays of sub-documents: each element gets its own schema's defaults.
        if (type.schema && Array.isArray(value)) {
            value.forEach((el: any) => fillDefaults(el, type.schema));
            return;
        }
        if (type.schema && value && typeof value === 'object') {
            fillDefaults(value, type.schema);
            return;
        }
        if (value !== undefined) return;
        if (type.instance === 'Array' || type.$isMongooseArray) {
            o[last] = [];
            return;
        }
        const def = type.defaultValue;
        if (def === undefined || typeof def === 'function') return;
        o[last] = copy(def);
    });
    return doc;
};

module.exports = { fillDefaults };
