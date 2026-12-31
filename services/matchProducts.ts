// Which products really match what a consumer entered as preferences, or
// what they liked (client 2026-12-17: "only show really matching products",
// the page showed the whole catalogue, best first). Nothing is filled up.
const { genderOf } = require('./aiMovies');

const low = (v: any) => String(v || '').toLowerCase();
const list = (v: any): string[] => (Array.isArray(v) ? v.map((x: any) => low(x).trim()).filter(Boolean) : []);

// The colour and style choices of the app (components/StylePrefsDialog.tsx).
const COLOURS: Record<string, RegExp> = {
    black: /black|charcoal/,
    blue: /blue|navy|indigo|teal/,
    beige: /beige|camel|sand|honey|khaki|\btan\b|taupe|oatmeal/,
    white: /white|cream|ivory|ecru/,
    grey: /gr[ae]y|silver/,
    brown: /brown|rust|chocolate|cognac/,
    green: /green|olive/,
    red: /\bred\b|burgundy|pink|blush/,
};
const STYLES: Record<string, RegExp> = {
    warm: /wool|cashmere|\bcoat|overcoat|sweater|knit|scarf/,
    light: /linen(?! suit)|summer|cotton|silk/,
    casual: /denim|jeans|sweater|shirt|bomber|knit/,
    smart: /blazer|trench|tweed|coat|tailor|suit|dinner jacket|gown/,
};
const MATERIALS: Record<string, RegExp> = {
    leather: /leather|lambskin|calfskin|nappa|suede/,
    denim: /denim|jeans/,
};

const colourOf = (p: any) => Object.keys(COLOURS).filter((k) => COLOURS[k].test(low(p.color)));
// The main material only: "100% wool; silk satin lapel" is a wool product.
const materialOf = (p: any) => `${low(p.detailFacts?.material).split(';')[0]} ${low(p.name)} ${low(p.productType)}`;

// "a white shirt for men": the other gender's products are left out.
const wantedGender = (words: string): '' | 'women' | 'men' => {
    const women = /\bwom[ae]n|\bfemale\b|\blad(?:y|ies)\b|\bher\b|\bwife\b|\bgirlfriend\b|女性|レディース|\bdamen|\bfrau|\bfemmes?\b|\bdames\b|\bvrouw/.test(words);
    const men = /\bm[ae]n\b|\bmale\b|\bhim\b|\bhusband\b|\bboyfriend\b|男性|メンズ|\bherren|\bhommes?\b|\bheren\b/.test(words);
    return women === men ? '' : women ? 'women' : 'men';
};

/** Preferences with something in them. */
const hasPreferences = (pr: any) => !!pr && typeof pr === 'object'
    && Object.values(pr).some((v: any) => (Array.isArray(v) ? v.length > 0 : !!v));

/**
 * The products that meet every chosen kind of preference (any one of the
 * choices within a kind). `byChoice` is false when only free words, or
 * choices the catalogue does not know (an old category), were given: then
 * the words have to be read by the AI.
 */
function matchingPreferences(products: any[], pr: any): { byChoice: boolean; products: any[] } {
    const known = new Set(products.map((p: any) => low(p.itemCategory)).filter(Boolean));
    const categories = list(pr.categories).filter((c) => known.has(c));
    const colours = list(pr.colours).filter((c) => COLOURS[c]);
    const materials = list(pr.materials);
    const styles = list(pr.styles).filter((c) => STYLES[c]);
    const budgets = list(pr.budgetEuro).map((b) => b.split('-').map(Number)).filter((b) => b.length === 2 && b.every((n) => !Number.isNaN(n)));
    const max = Number(pr.maxPriceEuro) || 0;
    const gender = wantedGender(low(pr.inTheirWords));
    const byChoice = !!(categories.length || colours.length || materials.length || styles.length || budgets.length || max);
    const found = products.filter((p: any) => {
        const price = Number(p.price) || 0;
        const material = materialOf(p);
        const text = `${material} ${low(p.itemCategory)}`;
        const g = genderOf(p);
        return (!gender || !g || g === gender)
            && (!categories.length || categories.includes(low(p.itemCategory)))
            && (!colours.length || colours.some((c) => COLOURS[c].test(low(p.color))))
            && (!materials.length || materials.some((m) => (MATERIALS[m] ? MATERIALS[m].test(material) : material.includes(m))))
            && (!styles.length || styles.some((x) => STYLES[x].test(text)))
            && (!budgets.length || (price > 0 && budgets.some(([lo, hi]) => price >= lo && price < hi)))
            && (!max || (price > 0 && price <= max));
    });
    return { byChoice, products: found };
}

/** A consumer's saved "Size and style" as preferences (the app sends the same). */
const preferencesFromStyle = (s: any): any => {
    if (!s) return null;
    const out: any = {};
    if (s.note) out.inTheirWords = s.note;
    if (s.category?.length) out.categories = s.category;
    if (s.colour?.length) out.colours = s.colour;
    if (s.material?.length) out.materials = s.material;
    if (s.style?.length) out.styles = s.style;
    if (s.budget?.length) out.budgetEuro = s.budget;
    if (s.maxPrice) out.maxPriceEuro = s.maxPrice;
    return Object.keys(out).length ? out : null;
};

/**
 * Products this consumer can wear: not made for the other gender, and, when
 * the product lists its sizes, there in their size.
 */
const wearableBy = (products: any[], who: { gender?: string, style?: any }): any[] => {
    const g = who.gender === 'female' ? 'women' : who.gender === 'male' ? 'men' : '';
    const size = (p: any) => {
        const kind = `${low(p.itemCategory)} ${low(p.productType)}`;
        if (/footwear|shoe|boot|sneaker/.test(kind)) return low(who.style?.shoe);
        if (/trouser|jeans|skirt|short/.test(kind)) return low(who.style?.sizeBottom);
        return low(who.style?.sizeTop);
    };
    return products.filter((p: any) => {
        const made = genderOf(p);
        if (g && made && made !== g) return false;
        const sizes = list((p.sizes || []).map((s: any) => s?.label));
        const own = size(p);
        // Only sizes written the same way can be compared ("46", "M").
        const sameKind = sizes.filter((x) => /^\d/.test(x) === /^\d/.test(own));
        return !own || !sameKind.length || sameKind.includes(own);
    });
};

const wordsOf = (p: any) => new Set(`${p.name || ''} ${p.productType || ''}`.toLowerCase().split(/[^a-zà-ÿ]+/)
    .filter((w) => w.length > 3 && !/^(women|with)$/.test(w) && !Object.values(COLOURS).some((re) => re.test(w))));
/** How well a product goes with one liked product; 0: not at all. */
function goesWith(p: any, f: any): number {
    const sameType = !!p.productType && p.productType === f.productType;
    const sameKind = !!p.itemCategory && p.itemCategory !== 'others' && p.itemCategory === f.itemCategory;
    if (!sameType && !sameKind) return 0;
    const a = genderOf(p); const b = genderOf(f);
    if (a && b && a !== b) return 0;
    const fw = wordsOf(f);
    const fc = colourOf(f);
    return 10 + (sameType ? 4 : 0)
        + 2 * [...wordsOf(p)].filter((w) => fw.has(w)).length
        + (colourOf(p).some((c) => fc.includes(c)) ? 2 : 0)
        + (p.brandInfo?.name && p.brandInfo.name === f.brandInfo?.name ? 1 : 0);
}

/** The products that go with the liked ones, closest first (never a liked one). */
function matchingLikes(products: any[], liked: any[], least = 1): any[] {
    const own = new Set(liked.map((f: any) => String(f._id)));
    return products
        .filter((p: any) => !own.has(String(p._id)))
        .map((p: any) => ({ p, n: Math.max(0, ...liked.map((f: any) => goesWith(p, f))) }))
        .filter((x: any) => x.n >= least)
        .sort((a: any, b: any) => b.n - a.n)
        .map((x: any) => x.p);
}

module.exports = { preferencesFromStyle, wearableBy, hasPreferences, matchingPreferences, matchingLikes };
