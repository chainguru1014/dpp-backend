// Format check for a code registered on a product (client 2026-12-11): the
// same rules as the admin's CSV import (frontend utils/identifierCsv.js), so
// a code that is not a real tag number / barcode / GS1 Digital Link is
// refused whatever sends it. The value is already normalised
// (utils/tagId.normalizeIdentifierValue). Returns '' when fine, else why not.
const gtinCheckOk = (digits: string) => {
    if (!/^\d{8,14}$/.test(digits)) return false;
    const sum = digits.slice(0, -1).split('').reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === Number(digits.slice(-1));
};

const identifierFormatError = (sourceType: string, value: string): string => {
    const v = String(value || '').trim();
    if (!v) return 'The code is empty.';
    if (v.length > 512) return 'The code is too long.';
    if (sourceType === 'rfid') {
        const hex = v.replace(/[:\s-]/g, '');
        if (!/^[0-9a-f]+$/i.test(hex)) return 'An RFID tag number (EPC) is hexadecimal (0-9, A-F).';
        if (hex.length < 24 || hex.length > 124 || hex.length % 4) return 'An RFID tag number (EPC) has 24 hexadecimal characters (96-bit) or more, in steps of 4.';
        return '';
    }
    if (sourceType === 'nfc') {
        // Or the item's GS1 Digital Link written onto the tag (the admin's
        // Create makes those, as RFID's tag numbers; client 2026-12-11).
        if (/^https?:\/\//i.test(v)) return identifierFormatError('gs1dl', v);
        const hex = v.replace(/[:\s-]/g, '');
        if (!/^[0-9a-f]+$/i.test(hex) || ![8, 14, 16, 20].includes(hex.length)) return 'An NFC tag ID is 4, 7, 8 or 10 bytes in hexadecimal.';
        return '';
    }
    if (sourceType === 'barcode') {
        if (!/^\d+$/.test(v) || ![8, 12, 13, 14].includes(v.length)) return 'A barcode is 8, 12, 13 or 14 digits.';
        if (!gtinCheckOk(v)) return 'The barcode has a wrong check digit.';
        return '';
    }
    if (sourceType === 'gs1dl') {
        let url: any;
        try { url = new URL(v); } catch (e) { return 'A GS1 Digital Link is a web link.'; }
        if (!/^https?:$/.test(url.protocol)) return 'A GS1 Digital Link starts with https://.';
        const m = url.pathname.match(/\/01\/(\d{8,14})(?:\/(?:10|22)\/[^/]+)*\/21\/([^/]{1,20})\/?$/);
        if (!m) return 'A GS1 Digital Link needs the GTIN after /01/ and the serial number after /21/.';
        if (!gtinCheckOk(m[1])) return 'The GTIN in the link has a wrong check digit.';
        return '';
    }
    return '';
};

module.exports = { identifierFormatError, gtinCheckOk };
