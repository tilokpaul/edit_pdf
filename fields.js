// Pure field detection and content-stream text surgery. No DOM, no pdf.js, no
// browser APIs, so node can test it directly (see test.mjs).
//
// A run is: { str, x, y, w, h, page }
// x,y is the text baseline origin in PDF user space (origin bottom-left),
// which is what both the canvas preview and pdf-lib need.

// Detection is deliberately looser than input validation: a form may already
// carry `+8801712345678`, and we still need to find it to replace it. What the
// user may TYPE is the stricter `valid` rule on each editable field below.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const FIELDS = [
  { key: 'givenName',       label: 'Given name',
    labels: /^(given\s*names?|first\s*name|fore\s*name)\b/i },
  { key: 'surname',         label: 'Surname',
    labels: /^(sur\s*name|family\s*name|last\s*name)\b/i },
  { key: 'passportNumber',  label: 'Passport number',
    labels: /passport\s*(no|number|#)/i,
    pattern: /^[A-Z]{1,2}\d{6,8}$/ },
  { key: 'nidNumber',       label: 'NID number',
    labels: /\b(nid|national\s*id)\b/i,
    pattern: /^(\d{10}|\d{13}|\d{17})$/ },
  { key: 'dateOfBirth',     label: 'Date of birth',
    labels: /(date\s*of\s*birth|\bdob\b|birth\s*date)/i,
    pattern: /^(\d{1,2}[/.\- ]\d{1,2}[/.\- ]\d{2,4}|\d{1,2}[ \-][A-Za-z]{3,9}[ \-]\d{4})$/ },
  { key: 'phoneNumber',     label: 'Contact number',
    labels: /(phone|mobile|contact\s*(no|number)|cell)/i,
    pattern: /^\+?(88)?01[3-9]\d{8}$/,
    valid: /^01\d{9}$/, hint: '11 digits starting with 01', mode: 'numeric' },
  { key: 'email',           label: 'Email',
    labels: /e[\s-]?mail/i,
    pattern: EMAIL,
    valid: EMAIL, hint: 'a valid email address, like name@example.com', mode: 'email' },
];

// All of FIELDS is still detected: the full label vocabulary is what keeps a
// label ("Passport No") from being mistaken for a value. Only these are editable.
export const EDITABLE = FIELDS.filter((f) => f.key === 'phoneNumber' || f.key === 'email');

export const clean = (s) => String(s).replace(/\s+/g, ' ').replace(/^[:\-–]\s*/, '').trim();

// A run that is itself a field label is never a value.
const isLabel = (s) => FIELDS.some((f) => f.labels.test(s));

const isValue = (s) => s.length > 0 && s.length < 60 && !isLabel(s) && !/^[:\-_.\s]+$/.test(s);

// Nearest value run to the right of the label on the same line, else the nearest
// run directly beneath it. Returns the run's index, or -1.
function labelAdjacent(runs, labelRe, used) {
  let best = -1, bestDist = Infinity;
  for (const lab of runs) {
    if (!labelRe.test(clean(lab.str))) continue;
    const right = [], below = [];
    runs.forEach((r, i) => {
      if (used.has(i) || r === lab || r.page !== lab.page || !isValue(clean(r.str))) return;
      if (Math.abs(r.y - lab.y) <= lab.h * 0.6 && r.x >= lab.x + lab.w * 0.6) {
        right.push([i, r.x - (lab.x + lab.w)]);
      } else if (lab.y - r.y > 0 && lab.y - r.y <= lab.h * 2.5 && Math.abs(r.x - lab.x) <= lab.w * 1.5) {
        below.push([i, (lab.y - r.y) + Math.abs(r.x - lab.x) * 0.5]);
      }
    });
    for (const [i, d] of (right.length ? right : below)) {
      if (d < bestDist) { bestDist = d; best = i; }
    }
  }
  return best;
}

// How far the value may grow to the right before it hits the next run on its
// line. A longer replacement should use the blank space a form leaves after a
// field rather than shrink itself into the old text's footprint.
function roomToTheRight(runs, r) {
  let room = Infinity;
  for (const o of runs) {
    if (o === r || o.page !== r.page) continue;
    if (Math.abs(o.y - r.y) > r.h * 0.6 || o.x <= r.x + 1) continue;
    room = Math.min(room, o.x - r.x - 2);
  }
  return room;
}

const hit = (runs, r) => ({
  value: clean(r.str),
  anchor: { page: r.page, x: r.x, y: r.y, w: r.w, h: r.h, maxW: roomToTheRight(runs, r) },
});

// runs -> { fieldKey: { value, anchor } }. Missing fields are simply absent.
export function detectFields(runs) {
  const out = {}, used = new Set();
  // Pass 1: self-identifying values (email, dates, ID numbers). A pattern only
  // counts when it matches the *whole* run, so stamping over it can never
  // erase neighbouring text that shares the run.
  for (const f of FIELDS) {
    if (!f.pattern) continue;
    const i = runs.findIndex((r, i) => !used.has(i) && f.pattern.test(clean(r.str)));
    if (i >= 0) { used.add(i); out[f.key] = hit(runs, runs[i]); }
  }
  // Pass 2: everything else, by proximity to its printed label.
  for (const f of FIELDS) {
    if (out[f.key]) continue;
    const i = labelAdjacent(runs, f.labels, used);
    if (i >= 0) { used.add(i); out[f.key] = hit(runs, runs[i]); }
  }
  return out;
}

// White-out rectangle for an anchor. y is a baseline, so the box has to reach
// below it to cover descenders. Only the fallback path needs this now.
export const coverBox = (a) => ({
  x: a.x - 1,
  y: a.y - a.h * 0.28,
  w: a.w + 2,
  h: a.h * 1.32,
});

// Width a replacement value may occupy: never less than the text it replaces,
// never past the next run on the line or the page's right margin.
export const drawWidth = (a, pageWidth, margin = 18) =>
  Math.max(a.w, Math.min(a.maxW === undefined ? Infinity : a.maxW, pageWidth - a.x - margin));

// Largest size <= base at which `text` still fits `boxW`. measure(text, size) -> width.
export function fitFontSize(text, boxW, base, measure) {
  let size = base;
  while (size > 4 && measure(text, size) > boxW) size -= 0.5;
  return size;
}

/* ---------- text-layer surgery ---------- */

// The value a form shows lives in the page content stream as the operand of a
// text operator: `(01712345678) Tj`, or split across a TJ array with kerning
// numbers wedged between the pieces: `[(017) -2 (12345678)] TJ`.
//
// Swapping that operand in place is the only way to actually REMOVE the old
// text - drawing over it merely hides it, and it stays copyable. It also makes
// the new value inherit the original's font, size, colour and position for
// free, because the surrounding Tf/Td/Tm operators are left untouched.
//
// ponytail: matches the value as literal bytes, so this covers fonts with a
// standard encoding (WinAnsi/MacRoman/Standard) - the common case for filled
// forms. A subsetted CID font stores glyph indices instead, and a hex string
// `<3031>` stores nibbles; neither matches, so the caller falls back to
// cover-and-redraw. Decoding those needs the font's Encoding/ToUnicode CMap -
// add it only if real forms turn out to need it.

// A value may be split between `)` and `(` with a kerning number in between.
const GAP = '(?:\\)\\s*-?[\\d.]+\\s*\\()?';

// PDF literal strings escape these three. Our inputs never contain them, but
// the value goes into a file we hand back to the user, so escape regardless.
const escapePdfString = (s) => s.replace(/[\\()]/g, '\\$&');

// Byte ranges of every literal string in the stream, so a match can be checked
// for being shown text rather than a number that happens to read the same.
function literalRanges(s) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (depth) {
      if (c === '\\') i++;                            // escaped char - skip both
      else if (c === '(') depth++;                    // literals may nest
      else if (c === ')' && --depth === 0) out.push([start, i]);
    } else if (c === '(') { depth = 1; start = i + 1; }
    else if (c === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; }
  }
  return out;
}

const inSomeRange = (ranges, i) => ranges.some(([a, b]) => i >= a && i < b);

// A match butted up against another letter or digit is part of a longer token,
// not the value: `01712345678` inside a reference number is not a phone number.
const WORDY = /[A-Za-z0-9]/;

// A form commonly prints the same number more than once - bare in one row and
// with the country code in another ("Phone No: 01869700836" / "Mobile/Cell No:
// 88001869700836"). swapInStream will not touch a value glued to more digits,
// because it cannot tell a country code from a longer reference number, so the
// accepted country-code forms are named here instead of loosening that guard.
//
// Sorted longest-first so `880...` is rewritten before `88...` gets a chance to
// match part of it and leave the number half-rewritten.
export const PHONE_PREFIXES =
  ['', '88', '880', '+88', '+880', '0088', '00880'].sort((a, b) => b.length - a.length);

// The (from, to) pairs to try for one field, so a prefixed copy of a phone
// number is rewritten with its prefix intact.
export const variants = (key, oldValue, newValue) =>
  (key === 'phoneNumber' ? PHONE_PREFIXES : ['']).map((p) => [p + oldValue, p + newValue]);

// Replace EVERY occurrence of oldValue in a page content stream (a latin1
// string), returning the rewritten stream, or null when there is nothing safe
// to replace. A match counts only if both ends sit inside a literal string and
// neither end is glued to a further letter or digit.
//
// Every occurrence, not just the first: forms routinely print a phone number
// twice, and leaving the second one behind would keep the old value in the
// file - which is the exact thing this function exists to prevent.
export function swapInStream(stream, oldValue, newValue) {
  if (!oldValue) return null;
  const body = [...oldValue].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(GAP);
  const ranges = literalRanges(stream);
  const hits = [];
  for (const m of stream.matchAll(new RegExp(body, 'g'))) {
    const end = m.index + m[0].length - 1;
    if (!inSomeRange(ranges, m.index) || !inSomeRange(ranges, end)) continue;
    if (WORDY.test(stream[m.index - 1] || '') || WORDY.test(stream[end + 1] || '')) continue;
    hits.push(m);
  }
  if (!hits.length) return null;
  let out = '', at = 0;
  for (const m of hits) {
    out += stream.slice(at, m.index) + escapePdfString(newValue);
    at = m.index + m[0].length;
  }
  return out + stream.slice(at);
}

/* ---------- compression ---------- */

// Render settings tried in order when shrinking a PDF to a target size, as
// [pageScale, jpegQuality]. MUST stay descending: shrinkToTarget keeps the last
// result it produced as the smallest one when nothing reaches the target.
export const STEPS = [[1.6, 0.72], [1.3, 0.6], [1.0, 0.5], [0.8, 0.42], [0.65, 0.35], [0.5, 0.28]];

// First rendering that fits `target` bytes, else the smallest one there is.
// `render(scale, quality)` returns the bytes for those settings.
export async function shrinkToTarget(render, target, steps = STEPS) {
  let out = null;
  for (const [scale, quality] of steps) {
    out = await render(scale, quality);
    if (out.length <= target) break;
  }
  return out;
}
