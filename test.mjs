// node test.mjs
import assert from 'node:assert/strict';
import { shrinkToTarget, STEPS } from './fields.js';

const bytes = (n) => ({ length: n });

// STEPS must shrink, or shrinkToTarget's "last one is the smallest" is a lie.
for (let i = 1; i < STEPS.length; i++) {
  assert.ok(STEPS[i][0] < STEPS[i - 1][0] && STEPS[i][1] < STEPS[i - 1][1], 'STEPS must descend');
}

// Stops at the first fit, and does no rendering past it.
let calls = [];
let got = await shrinkToTarget(async (s, q) => { calls.push([s, q]); return bytes(s * 100000); }, 100000);
assert.equal(got.length, 100000);
assert.deepEqual(calls, [STEPS[0], STEPS[1], STEPS[2]]);

// Nothing fits: returns the smallest, which is the last step.
calls = [];
got = await shrinkToTarget(async (s, q) => { calls.push([s, q]); return bytes(s * 1e9); }, 1);
assert.equal(got.length, STEPS.at(-1)[0] * 1e9);
assert.equal(calls.length, STEPS.length);

// Already a fit on the first try.
got = await shrinkToTarget(async () => bytes(10), 1000);
assert.equal(got.length, 10);

console.log('ok');
