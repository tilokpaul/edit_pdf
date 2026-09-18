// node test.mjs
import assert from 'node:assert/strict';
import { detectFields, coverBox, fitFontSize, drawWidth, swapInStream, EDITABLE, FIELDS } from './fields.js';

const run = (str, x, y, w, h = 10, page = 0) => ({ str, x, y, w, h, page });

// A two-column form: labels at x=50, values at x=160, one field per line.
const form = [
  run('Surname', 50, 700, 45),        run('RAHMAN', 160, 700, 50),
  run('Given Names', 50, 680, 70),    run('TILOK KUMAR', 160, 680, 80),
  run('Passport No', 50, 660, 65),    run('BX1234567', 160, 660, 60),
  run('National ID', 50, 640, 62),    run('1990123456789', 160, 640, 75),
  run('Date of Birth', 50, 620, 72),  run('12/03/1990', 160, 620, 55),
  run('Mobile', 50, 600, 40),         run('01712345678', 160, 600, 65),
  run('E-mail', 50, 580, 42),         run('a.b@example.com', 160, 580, 85),
];

const got = detectFields(form);

assert.equal(got.surname.value, 'RAHMAN');            // adjacency picks the neighbour...
assert.equal(got.givenName.value, 'TILOK KUMAR');     // ...not the label itself
assert.equal(got.passportNumber.value, 'BX1234567');
assert.equal(got.nidNumber.value, '1990123456789');
assert.equal(got.dateOfBirth.value, '12/03/1990');
assert.equal(got.phoneNumber.value, '01712345678');
assert.equal(got.email.value, 'a.b@example.com');

// The anchor must be the value's box, because that is where we stamp.
assert.equal(got.email.anchor.x, 160);
assert.equal(got.email.anchor.y, 580);
assert.equal(got.email.anchor.w, 85);

// Nothing sits to the right of a value in this form, so it may grow to the margin.
assert.equal(got.surname.anchor.maxW, Infinity);
assert.equal(drawWidth(got.surname.anchor, 595), 595 - 160 - 18);
// ...but a run to the right caps it, so the replacement cannot overprint it.
const crowded = detectFields([run('Surname', 50, 700, 45), run('RAHMAN', 160, 700, 50), run('(as in passport)', 240, 700, 90)]);
assert.equal(crowded.surname.anchor.maxW, 240 - 160 - 2);
assert.equal(drawWidth(crowded.surname.anchor, 595), 78);
// A value never shrinks below the text it replaces, even in a cramped page.
assert.equal(drawWidth({ x: 500, y: 0, w: 50, h: 10, maxW: Infinity }, 520), 50);

// Absent fields are absent, not blank strings.
const sparse = detectFields([run('Surname', 50, 700, 45), run('RAHMAN', 160, 700, 50)]);
assert.equal(sparse.surname.value, 'RAHMAN');
assert.equal(sparse.email, undefined);
assert.equal(sparse.passportNumber, undefined);

// A value glued to its label in one run is NOT claimed: covering that run would
// erase the label too.
assert.equal(detectFields([run('E-mail: a.b@example.com', 50, 580, 130)]).email, undefined);

// Each run is used once, so two same-shaped values don't collapse onto one anchor.
const two = detectFields([run('BX1234567', 160, 660, 60), run('CY7654321', 160, 640, 60)]);
assert.equal(two.passportNumber.value, 'BX1234567');

// coverBox reaches below the baseline for descenders, and past both ends.
const box = coverBox({ x: 100, y: 500, w: 40, h: 10 });
assert.ok(box.y < 500 && box.y + box.h > 510 && box.x < 100 && box.w > 40);

// fitFontSize shrinks to fit and never goes below the floor.
const measure = (t, s) => t.length * s * 0.5;
assert.equal(fitFontSize('abcd', 100, 12, measure), 12);          // already fits
assert.ok(measure('abcdefghij', fitFontSize('abcdefghij', 20, 12, measure)) <= 20);
assert.equal(fitFontSize('x'.repeat(500), 10, 12, measure), 4);   // impossible -> floor

// Only contact number and email are offered as inputs; the rest are still detected
// so their labels are never mistaken for values.
assert.deepEqual(EDITABLE.map((f) => f.key), ['phoneNumber', 'email']);

/* ---------- what the user may type ---------- */

const rule = (k) => EDITABLE.find((f) => f.key === k).valid;

// Contact number: exactly 11 digits, starting 01.
assert.ok(rule('phoneNumber').test('01712345678'));
assert.ok(rule('phoneNumber').test('01012345678'));
assert.ok(!rule('phoneNumber').test('0171234567'));      // 10 digits
assert.ok(!rule('phoneNumber').test('017123456789'));    // 12 digits
assert.ok(!rule('phoneNumber').test('02712345678'));     // does not start 01
assert.ok(!rule('phoneNumber').test('+8801712345678'));  // typed, not detected
assert.ok(!rule('phoneNumber').test('0171234567a'));
assert.ok(!rule('phoneNumber').test('01712 345678'));

// Email: must actually look like an address.
assert.ok(rule('email').test('a.b@example.com'));
assert.ok(rule('email').test('A.B@EXAMPLE.COM'));        // uppercased before export
assert.ok(!rule('email').test('not-an-email'));
assert.ok(!rule('email').test('a@b'));                   // no TLD
assert.ok(!rule('email').test('a b@example.com'));
assert.ok(!rule('email').test('@example.com'));

// Detection stays looser than typing, or a form already carrying a country code
// could never be found and replaced.
assert.ok(FIELDS.find((f) => f.key === 'phoneNumber').pattern.test('+8801712345678'));

/* ---------- text-layer surgery ---------- */

// The plain case: the value is one Tj operand, and the swap leaves every
// surrounding operator (and therefore the font, size and position) untouched.
assert.equal(
  swapInStream('BT /F1 9 Tf 72 640 Td (01712345678) Tj ET', '01712345678', '01798765432'),
  'BT /F1 9 Tf 72 640 Td (01798765432) Tj ET');

// Split across a TJ array by kerning: the pieces collapse into one string.
assert.equal(
  swapInStream('[(017) -2 (12345678)] TJ', '01712345678', '01798765432'),
  '[(01798765432)] TJ');

// The old value must be GONE, not merely covered - that is the whole point.
assert.ok(!swapInStream('(a.b@example.com) Tj', 'a.b@example.com', 'c@d.org')
  .includes('a.b@example.com'));

// A number outside any string that happens to read the same is not text and
// must never be rewritten - that would move or resize unrelated content.
assert.equal(swapInStream('1 0 0 1 01712345678 Td', '01712345678', 'X'), null);
assert.equal(swapInStream('(x) Tj 500 Tz', '500', '9'), null);

// Forms print a phone number twice; replacing only the first would leave the
// old value in the file, so every shown occurrence goes.
assert.equal(swapInStream('(01712345678) Tj (01712345678) Tj', '01712345678', 'X'),
             '(X) Tj (X) Tj');
// A second occurrence that is not shown text is left exactly as it was.
assert.equal(swapInStream('700 Td (700) Tj', '700', '800'), '700 Td (800) Tj');

// A value glued to further digits is part of a longer token, not the value.
assert.equal(swapInStream('(0171234567890) Tj', '01712345678', 'X'), null);
assert.equal(swapInStream('(REF01712345678) Tj', '01712345678', 'X'), null);
// ...but ordinary punctuation and spaces around it are fine.
assert.equal(swapInStream('(Tel: 01712345678) Tj', '01712345678', 'X'), '(Tel: X) Tj');

// Absent value -> caller falls back rather than corrupting the stream.
assert.equal(swapInStream('(something else) Tj', '01712345678', 'X'), null);
assert.equal(swapInStream('(x) Tj', '', 'X'), null);

// Regex metacharacters in a detected value are literal, not pattern syntax.
assert.equal(swapInStream('(a.b@x.com) Tj', 'a.b@x.com', 'q@y.org'), '(q@y.org) Tj');
assert.equal(swapInStream('(aXb@x.com) Tj', 'a.b@x.com', 'q@y.org'), null);

// A replacement carrying PDF string syntax is escaped, so it cannot break out
// of the literal and be read as operators.
assert.equal(swapInStream('(old) Tj', 'old', 'a(b)c\\d'), '(a\\(b\\)c\\\\d) Tj');

// An escaped paren inside a literal does not end it, so a value sitting after
// one is still seen as text.
assert.equal(swapInStream('(note \\) 01712345678) Tj', '01712345678', 'X'),
             '(note \\) X) Tj');

// A `(` inside a comment is not the start of a string.
assert.equal(swapInStream('% ( comment\n(01712345678) Tj', '01712345678', 'X'),
             '% ( comment\n(X) Tj');

console.log('ok - all field detection and text surgery checks passed');
