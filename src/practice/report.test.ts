import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnswerMarks } from './anchor';
import { reportLead } from './report';

const marks = (levels: (0 | 1 | 2 | 3 | null)[], change: string, worked: string | null = null): AnswerMarks => ({
  parts: levels.map((level) => ({ part: 'episode', level, quote: null, note: '' })),
  change,
  worked,
  said: [],
  leftOut: [],
  claims: [],
  unbacked: [],
});

test('the weakest answers give what to work on, three at most, and the strongest what worked', () => {
  const lead = reportLead([
    { topic: 0, marks: marks([3, 3], 'a', 'best') },
    { topic: 1, marks: marks([0, 1], 'b', 'other') },
    { topic: 2, marks: null },
    { topic: 3, marks: marks([null, 2], 'c') },
    { topic: 4, marks: marks([2, 2], 'd') },
  ]);
  assert.deepEqual(lead.changes.map((c) => c.topic), [1, 3, 4]);
  assert.deepEqual(lead.worked, { topic: 0, text: 'best' });
});

test('a round nothing was marked in leads with nothing', () => {
  assert.deepEqual(reportLead([{ topic: 0, marks: null }]), { changes: [], worked: null });
});
