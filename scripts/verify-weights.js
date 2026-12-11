/**
 * scripts/verify-weights.js — Weight-rule + draw determinism self-check.
 *
 * Run: npm test  (or: node scripts/verify-weights.js)
 * Checks, for group sizes 2, 4, 10, 30:
 *   - weights sum to exactly 100% (within 1e-9)
 *   - n=10 matches the known values (rank 1 ≈ 14.09%, rank 10 ≈ 5.91%)
 *   - n>=4 respects the 2% floor and the 30% cap
 *   - n<4 falls back to equal weights and returns a weightNote
 *   - pickGroups is deterministic for a given seed
 * Exits non-zero on any failure.
 */
'use strict';

const assert = require('node:assert');
const { computeWeights, pickGroups } = require('../src/services/draw');

function close(a, b, eps = 1e-9) { return Math.abs(a - b) <= eps; }

for (const n of [2, 4, 10, 30]) {
  const { weights, equalFallback, weightNote } = computeWeights(n);
  assert.strictEqual(weights.length, n, `n=${n}: length`);
  const sum = weights.reduce((a, b) => a + b, 0);
  assert.ok(close(sum, 1), `n=${n}: sum=${sum}`);
  if (n < 4) {
    assert.strictEqual(equalFallback, true, `n=${n}: expected equal fallback`);
    assert.ok(weightNote && weightNote.length > 0, `n=${n}: expected weightNote`);
    assert.ok(weights.every((w) => close(w, 1 / n)), `n=${n}: equal weights`);
  } else {
    assert.strictEqual(equalFallback, false, `n=${n}: unexpected equal fallback`);
    assert.strictEqual(weightNote, null, `n=${n}: unexpected weightNote`);
    assert.ok(weights.every((w) => w >= 0.02 - 1e-12), `n=${n}: floor violated`);
    assert.ok(weights.every((w) => w <= 0.30 + 1e-12), `n=${n}: cap violated`);
    assert.ok(weights.every((w, i) => i === 0 || w <= weights[i - 1] + 1e-12), `n=${n}: not rank-ordered`);
  }
  console.log(`n=${String(n).padStart(2)}: sum=${sum.toFixed(12)} rank1=${(weights[0] * 100).toFixed(2)}% rankN=${(weights[n - 1] * 100).toFixed(2)}% equalFallback=${equalFallback}`);
}

const w10 = computeWeights(10).weights;
assert.ok(close(w10[0], 0.1409090909, 1e-6), `n=10 rank1=${w10[0]}`);
assert.ok(close(w10[9], 0.0590909091, 1e-6), `n=10 rank10=${w10[9]}`);
console.log('n=10 rank1 14.09% / rank10 5.91% confirmed.');

const tickers = Array.from({ length: 500 }, (_, i) => `T${i}`);
const a = pickGroups(tickers, 5, 10, '20261211');
const b = pickGroups(tickers, 5, 10, '20261211');
assert.deepStrictEqual(a, b, 'same seed must give identical draws');
const c = pickGroups(tickers, 5, 10, 'different-seed');
assert.notDeepStrictEqual(a, c, 'different seed should give a different draw');
console.log('Determinism confirmed: same seed -> identical draws (5 groups x 10).');

console.log('All weight/draw checks passed.');
