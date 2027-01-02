import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PART_KEYS, partsFor, rubricLines } from './rubric';

const KINDS = ['about_you', 'technical', 'behavioral', 'company'] as const;

test('every kind of question is marked on four parts, none twice', () => {
  for (const kind of KINDS) {
    const parts = partsFor(kind);
    assert.equal(parts.length, 4, kind);
    assert.equal(new Set(parts).size, 4, kind);
  }
});

test('every part belongs to some kind of question', () => {
  const used = new Set(KINDS.flatMap((kind) => [...partsFor(kind)]));
  assert.deepEqual([...used].sort(), [...PART_KEYS].sort());
});

test('the prompt carries each part by its key with four described levels', () => {
  const lines = rubricLines('behavioral');
  for (const key of partsFor('behavioral')) assert.ok(lines.includes(`"${key}" — `), key);
  assert.equal(lines.match(/^ {2}[0-3] \((missing|partial|solid|strong)\): \S/gm)?.length, 16);
  assert.ok(!lines.includes('"correct"'));
});
