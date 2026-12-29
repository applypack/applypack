import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingKind } from './missing';

test('a missing page says which of three things happened (#768)', () => {
  assert.equal(missingKind('GET', 404, '/jobs/999999'), 'job', 'a job deleted by the cleanup, reached by an old link');
  assert.equal(missingKind('GET', 404, '/jobs/12/target'), 'job');
  assert.equal(missingKind('GET', 404, '/nope/abc'), 'page');
  assert.equal(missingKind('GET', 404, '/jobs/import/abc'), 'page', 'only a numbered job is a job');
  assert.equal(missingKind('GET', 400, '/jobs/abc'), 'address');
  assert.equal(missingKind('GET', 400, '/jobs'), 'address', 'a query value no page reads');
});

test('a form refused in one line gets a page of its own (#798)', () => {
  assert.equal(missingKind('POST', 400, '/facts'), 'form');
  assert.equal(missingKind('POST', 413, '/jobs/new'), 'large');
  assert.equal(missingKind('POST', 404, '/jobs/12/status'), 'job', 'the job was deleted while the page stood open');
});

test('every other answer is left as the route wrote it', () => {
  for (const status of [200, 303, 403, 409, 500, 503]) {
    assert.equal(missingKind('POST', status, '/jobs/12/status'), null, String(status));
    assert.equal(missingKind('GET', status, '/jobs/12'), null, String(status));
  }
});
