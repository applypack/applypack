import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryOf, readSpans } from './delivery';

test('length runs from the first word to the last, pace over the time spoken', () => {
  const spans = [{ from: 2_000, to: 32_000 }, { from: 33_500, to: 63_500 }];
  assert.deepEqual(deliveryOf(spans, 130), { seconds: 62, wordsPerMinute: 130, longestPauseSeconds: 1.5 });
});

test('one stretch of speech has no pause', () => {
  assert.equal(deliveryOf([{ from: 0, to: 10_000 }], 20).longestPauseSeconds, 0);
});

test('spans are read from a form and from a row; anything else is a typed answer', () => {
  assert.deepEqual(readSpans('[{"from":0,"to":500}]'), [{ from: 0, to: 500 }]);
  assert.deepEqual(readSpans([{ from: 0, to: 500 }]), [{ from: 0, to: 500 }]);
  for (const bad of ['', 'nonsense', '[]', null, undefined, [{ from: 5, to: 5 }], [{ from: 0, to: 900 }, { from: 500, to: 1_000 }], [{ from: -1, to: 3 }]]) {
    assert.equal(readSpans(bad), null, JSON.stringify(bad));
  }
});
