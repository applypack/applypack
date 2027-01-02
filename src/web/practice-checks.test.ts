import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkState, forgetCheck, jobChecking, startCheck } from './practice-checks';

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('a check at work is not started twice, and is gone once the answer is marked', async () => {
  let finish: (marked: boolean) => void = () => {};
  const work = () => new Promise<boolean>((resolve) => (finish = resolve));
  assert.equal(startCheck(1, 7, work), true);
  assert.equal(startCheck(1, 7, work), false);
  assert.equal(checkState(1), 'checking');
  assert.equal(jobChecking(7), true);
  assert.equal(jobChecking(8), false);
  finish(true);
  await settled();
  assert.equal(checkState(1), null);
  assert.equal(jobChecking(7), false);
});

test('a check that marked nothing, or threw, is remembered as failed and may be started again', async () => {
  startCheck(2, 7, async () => false);
  startCheck(3, 7, async () => {
    throw new Error('engine down');
  });
  await settled();
  assert.equal(checkState(2), 'failed');
  assert.equal(checkState(3), 'failed');
  assert.equal(jobChecking(7), false);
  assert.equal(startCheck(2, 7, async () => true), true);
  await settled();
  assert.equal(checkState(2), null);
  forgetCheck(3);
  assert.equal(checkState(3), null);
});

test('a check whose process died under it stops counting', () => {
  const start = Date.UTC(2027, 0, 1);
  startCheck(4, 9, () => new Promise<boolean>(() => {}), start);
  assert.equal(checkState(4, start + 9 * 60_000), 'checking');
  assert.equal(jobChecking(9, start + 11 * 60_000), false);
  assert.equal(checkState(4, start + 11 * 60_000), null);
});
