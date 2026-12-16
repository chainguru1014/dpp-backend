const crypto = require('crypto');

// Staff passwords: scrypt with a random salt (Node's own crypto, no extra
// package). Stored as "scrypt$<salt hex>$<hash hex>".
const KEYLEN = 64;

const hashPassword = (password: string): string => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
    return `scrypt$${salt}$${hash}`;
};

const verifyPassword = (password: string, stored: string): boolean => {
    const [kind, salt, hash] = String(stored || '').split('$');
    if (kind !== 'scrypt' || !salt || !hash) return false;
    const test = crypto.scryptSync(String(password), salt, KEYLEN);
    const known = Buffer.from(hash, 'hex');
    return known.length === test.length && crypto.timingSafeEqual(known, test);
};

// Password every working employee and Supervisor starts with (client
// 2026-12-15, Supervisors too since 2026-12-16; each can change it later in
// Edit profile, and the super admin or their Supervisor on the Employees
// page). Set only in the host's .env (DEFAULT_STAFF_PASSWORD), never
// in git; when unset, new staff get no password (email code only).
const DEFAULT_STAFF_PASSWORD = process.env.DEFAULT_STAFF_PASSWORD || '';

// At least 8 characters, with a letter and a digit.
const passwordProblem = (password: any): string => {
    const p = String(password || '');
    if (p.length < 8) return 'The password needs at least 8 characters.';
    if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'The password needs at least one letter and one number.';
    return '';
};

// A password the super admin or a Supervisor sets on the Employees page:
// at least 8 characters (numbers only allowed, like the default 123456789).
const adminPasswordProblem = (password: any): string => {
    const p = String(password || '');
    if (p.trim().length < 8) return 'The password needs at least 8 characters.';
    if (p.length > 128) return 'The password can have at most 128 characters.';
    return '';
};

// Whether a password is the shared starting one (shown on the Employees page).
const isDefaultPassword = (password: any): boolean => !!DEFAULT_STAFF_PASSWORD && String(password) === DEFAULT_STAFF_PASSWORD;

module.exports = { hashPassword, verifyPassword, passwordProblem, adminPasswordProblem, isDefaultPassword, DEFAULT_STAFF_PASSWORD };
