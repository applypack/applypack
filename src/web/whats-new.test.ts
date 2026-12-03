import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasUnseenRelease, isUnseen, markReleaseSeen, shippedReleases, unseenRelease, withUnseenRelease, RELEASES_SHOWN } from './whats-new';

test('the menu points at the notes after an update, never on a new install', () => {
  assert.equal(hasUnseenRelease(null, '2.73.0', false), false);
  assert.equal(hasUnseenRelease(null, '2.73.0', true), true);
  assert.equal(hasUnseenRelease('2.72.0', '2.73.0', true), true);
  assert.equal(hasUnseenRelease('2.73.0', '2.73.0', true), false);
  // A downgrade has nothing new to show.
  assert.equal(hasUnseenRelease('2.74.0', '2.73.0', true), false);
});

test('a release is new when it came after the last one opened', () => {
  assert.equal(isUnseen('2.73.0', '2.71.1', '2.73.0'), true);
  assert.equal(isUnseen('2.72.0', '2.71.1', '2.73.0'), true);
  assert.equal(isUnseen('2.71.1', '2.71.1', '2.73.0'), false);
  assert.equal(isUnseen('2.73.0', null, '2.73.0'), true);
  assert.equal(isUnseen('2.72.0', null, '2.73.0'), false);
});

test('the page that shows the notes clears the mark for its own answer', () => {
  assert.equal(unseenRelease(), false);
  withUnseenRelease(true, () => {
    assert.equal(unseenRelease(), true);
    markReleaseSeen();
    assert.equal(unseenRelease(), false);
  });
});

test('the releases come from the file in this checkout, newest first, capped', () => {
  const all = shippedReleases();
  assert.equal(all.length, RELEASES_SHOWN);
  assert.ok(all.every((r) => r.sections.length > 0));
});
