import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankPracticeJobs, roundFor, type PracticeJob } from './practice-jobs';

const job = (id: number, over: Partial<PracticeJob> = {}): PracticeJob => ({ id, name: `Job ${id}`, stage: null, prepared: false, practisedAt: null, held: [], ...over });

test('the job an interview is coming for is offered first, and a closed one last', () => {
  const ranked = rankPracticeJobs([
    job(1, { stage: 'rejected', practisedAt: new Date('2027-01-01') }),
    job(2),
    job(3, { prepared: true }),
    job(4, { practisedAt: new Date('2026-12-20') }),
    job(5, { stage: 'applied', practisedAt: new Date('2026-12-30') }),
    job(6, { stage: 'screen' }),
  ]);
  assert.deepEqual(ranked.map((j) => j.id), [6, 5, 4, 3, 2, 1]);
});

test('the round offered follows the stage, else the kind held least', () => {
  assert.equal(roundFor(job(1, { stage: 'tech' })), 'technical');
  assert.equal(roundFor(job(1, { held: ['recruiter', 'behavioral'] })), 'technical');
});
