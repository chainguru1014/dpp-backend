// Error messages that reach a screen (app and admin) as polite, plain
// sentences (EU audit 2026-12-24): no field names, no "undefined route",
// no exclamation marks. Every response with status >= 400 passes here.
const EXACT: Record<string, string> = {
  'undefined route': 'This page could not be found.',
  'User name or password is wrong!': 'The email or password is not right. Please try again.',
  'Too many attempts from this IP, please try again later': 'Too many attempts. Please wait a few minutes and try again.',
  'Too many code requests from this IP, please try again later': 'Too many code requests. Please wait a few minutes and try again.',
  'Too many attempts. Request a new code.': 'Too many attempts. Please request a new code.',
  'Code expired. Request a new one.': 'This code has expired. Please request a new one.',
  'Invalid code': 'This code is not valid. Please check it and try again.',
  'Invalid user type': 'This account type is not valid.',
  'Invalid id': 'This item could not be found.',
  'Invalid product id': 'This product could not be found.',
  'Invalid device id': 'This device could not be found.',
  'product already exists': 'This product already exists.',
  'Type at least 2 characters to search': 'Please type at least 2 characters to search.',
};
const SORRY = 'Something is missing or not valid. Please check and try again.';

export function politeMessage(m: string): string {
  if (!m || typeof m !== 'string') return m;
  const t = m.trim();
  if (EXACT[t]) return EXACT[t];
  // Developer wording (field names, "must be", "is required").
  if (/\b[a-z]+_[a-z_]+\b|\b[a-z]+[A-Z][a-zA-Z]+\b/.test(t) && /(required|must be|must)\b/.test(t)) return SORRY;
  if (/^[a-z][a-zA-Z_, ]* (is|are) required\.?$/.test(t) || /^[a-z]+ must be /.test(t)) return SORRY;
  // "Product not found" → "This product could not be found."
  const nf = t.match(/^([A-Z][A-Za-z ]{1,40}) not found\.?$/);
  if (nf) {
    const words = nf[1].split(' ').map((w, i) => (i === 0 && !/^[A-Z]{2,}$/.test(w) ? w.toLowerCase() : w));
    return `This ${words.join(' ')} could not be found.`;
  }
  // A sentence ends with a full stop, not "!".
  if (/^[A-Z].*[a-z0-9)]$/.test(t) && t.includes(' ')) return `${t}.`;
  return t.replace(/!$/, '.');
}

/** Express middleware: polish `message` of every error response. */
export function politeErrors(req: any, res: any, next: any) {
  const json = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode >= 400 && body && typeof body.message === 'string') body.message = politeMessage(body.message);
    return json(body);
  };
  next();
}
