import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inlineParts, parseChangelog } from './changelog';

const SAMPLE = `# Changelog

Words about the format.

## [2.1.0] — 2026-11-15

### Added
- **A log file** (#769). Under \`npm start\` the worker
  writes to a file.
- A second thing.

### Fixed
The rest of #770:
- One fix, with a [link](https://example.com/x) in it.

## [2.0.1] - 2026-11-01
- A bullet right under the version.

## [2.0.0]

### Changed

[2.0.0]: https://example.com/compare
`;

test('reads versions, dates, headings, wrapped bullets and the sentence above them', () => {
  assert.deepEqual(parseChangelog(SAMPLE), [
    {
      version: '2.1.0',
      date: '2026-11-15',
      sections: [
        { heading: 'Added', notes: [], items: ['**A log file** (#769). Under `npm start` the worker writes to a file.', 'A second thing.'] },
        { heading: 'Fixed', notes: ['The rest of #770:'], items: ['One fix, with a [link](https://example.com/x) in it.'] },
      ],
    },
    { version: '2.0.1', date: '2026-11-01', sections: [{ heading: '', notes: [], items: ['A bullet right under the version.'] }] },
    // A heading with nothing under it is not a section; the link definitions are not text.
    { version: '2.0.0', date: null, sections: [] },
  ]);
});

test('stops at the limit, and reads nothing from a file that is no changelog', () => {
  assert.deepEqual(parseChangelog(SAMPLE, 1).map((r) => r.version), ['2.1.0']);
  assert.deepEqual(parseChangelog(''), []);
  assert.deepEqual(parseChangelog('<html><script>alert(1)</script></html>\n- a bullet with no release'), []);
});

test('a line keeps its bold and its code, and a link keeps only its words', () => {
  assert.deepEqual(inlineParts('**Bold** then `code`, a [link](https://example.com) and <b>markup</b>.'), [
    { kind: 'strong', text: 'Bold' },
    { kind: 'text', text: ' then ' },
    { kind: 'code', text: 'code' },
    { kind: 'text', text: ', a link and <b>markup</b>.' },
  ]);
  assert.deepEqual(inlineParts(''), []);
});

test('the file in this checkout opens with the release package.json names', () => {
  const root = join(__dirname, '..');
  const releases = parseChangelog(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  assert.equal(releases[0]?.version, pkg.version);
  assert.ok(releases.length > 50);
  // Every release it finds says something, or the page would draw an empty card.
  assert.deepEqual(releases.slice(0, 20).filter((r) => r.sections.length === 0).map((r) => r.version), []);
});
