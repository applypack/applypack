import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idsFromArgs, missingIds } from './id-args';

test('no flag means no filter', () => {
  assert.equal(idsFromArgs(['--write'], '--only'), null);
});

test('one id or a comma list is read', () => {
  assert.deepEqual(idsFromArgs(['--only', '7'], '--only'), [7]);
  assert.deepEqual(idsFromArgs(['--dry-run', '--only', '413, 515'], '--only'), [413, 515]);
});

test('a typo or a missing value throws instead of dropping the filter', () => {
  assert.throws(() => idsFromArgs(['--screening', 'zzz'], '--screening'), /not an id: "zzz"/);
  assert.throws(() => idsFromArgs(['--only', 'abc'], '--only'), /not an id/);
  assert.throws(() => idsFromArgs(['--only', '4,x'], '--only'), /not an id: "x"/);
  assert.throws(() => idsFromArgs(['--only', '0'], '--only'), /not an id/);
  assert.throws(() => idsFromArgs(['--only', '1.5'], '--only'), /not an id/);
  assert.throws(() => idsFromArgs(['--only'], '--only'), /needs an id/);
  assert.throws(() => idsFromArgs(['--only', '--write'], '--only'), /needs an id/);
});

test('missingIds names the ids a lookup did not return', () => {
  assert.deepEqual(missingIds([3, 999], [3]), [999]);
  assert.deepEqual(missingIds([3], [3]), []);
});
