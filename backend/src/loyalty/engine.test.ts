import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsEarned, redemption, pointsToReverse, stamps } from './engine.ts';

test('₹100 earns 10 points, fractions round down', () => {
  assert.equal(pointsEarned(10_000), 10);
  assert.equal(pointsEarned(9_999), 9);
  assert.equal(pointsEarned(0), 0);
});
test('rejects negative or fractional money', () => {
  assert.throws(() => pointsEarned(-1));
  assert.throws(() => pointsEarned(10.5));
});
test('100 points = ₹10, whole blocks only', () => {
  assert.deepEqual(redemption(250, 300, 50_000), { points: 200, discountPaise: 2_000 });
});
test('redemption limits', () => {
  assert.throws(() => redemption(50, 300, 50_000), /minimum/);
  assert.throws(() => redemption(200, 100, 50_000), /insufficient/);
  assert.throws(() => redemption(100, 100, 500), /too small/);
});
test('split refunds reverse exactly what was earned', () => {
  const a = pointsToReverse(10, 10_000, 0, 3_333);
  const b = pointsToReverse(10, 10_000, 3_333, 3_333);
  const c = pointsToReverse(10, 10_000, 6_666, 3_334);
  assert.equal(a + b + c, 10);
  assert.throws(() => pointsToReverse(10, 10_000, 10_000, 1));
});
test('buy 5 get 1', () => {
  assert.deepEqual(stamps(4, 1), { freeItems: 1, stampsLeft: 0 });
  assert.deepEqual(stamps(3, 9), { freeItems: 2, stampsLeft: 2 });
});
