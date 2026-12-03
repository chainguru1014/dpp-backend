// NFC tag UIDs and RFID EPCs are hex, but readers write them differently:
// "04:A2:3B:1C", "04 a2 3b 1c", "04a23b1c". One stored form (upper-case hex,
// no separators) so a tag registered in the admin site matches the same tag
// read by an Android phone, an iPhone or a desktop reader.
const HEX_ID = /^[0-9a-f]{2}([:\s-]?[0-9a-f]{2})+$/i;

const isHexTagId = (value: string) => HEX_ID.test(String(value || '').trim());

// The stored form of an identifier: tag IDs (nfc/rfid) in canonical hex, any
// other value (a barcode, a URL, NDEF text) only trimmed.
const normalizeIdentifierValue = (sourceType: string, rawValue: any): string => {
    const trimmed = String(rawValue ?? '').trim();
    if ((sourceType === 'nfc' || sourceType === 'rfid') && isHexTagId(trimmed)) {
        return trimmed.replace(/[:\s-]/g, '').toUpperCase();
    }
    return trimmed;
};

// Every spelling the same tag may already be stored under (rows registered
// before normalisation kept the reader's own form).
const identifierLookupValues = (rawValue: any): string[] => {
    const trimmed = String(rawValue ?? '').trim();
    if (!trimmed) return [];
    const out = new Set<string>([trimmed]);
    if (isHexTagId(trimmed)) {
        const hex = trimmed.replace(/[:\s-]/g, '').toUpperCase();
        const pairs = hex.match(/.{2}/g) || [];
        out.add(hex);
        out.add(hex.toLowerCase());
        out.add(pairs.join(':'));
        out.add(pairs.join(':').toLowerCase());
        out.add(pairs.join(' '));
    }
    return [...out];
};

module.exports = { normalizeIdentifierValue, identifierLookupValues, isHexTagId };
