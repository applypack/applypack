import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrepQuestion } from '../interview/prompts';
import { planRound, INTERVIEWS, roundMinutes, suggestRound } from './rounds';
import { SPOKEN } from './spoken';
import { questionKeyOf } from './view';

const prepared = (question: string, kind: PrepQuestion['kind']): PrepQuestion => ({ kind, question, why: '', answer: ['A point.'], based_on: [], missing: null, unbacked: [], posted: [] });
const NONE: ReadonlySet<string> = new Set();

test('the job’s own questions of the round’s kind come first, and the list fills the rest', () => {
  const plan = planRound('technical', 10, [prepared('Why Postgres?', 'technical'), prepared('A conflict?', 'behavioral')], NONE, 'en');
  assert.equal(plan.length, 4);
  assert.equal(plan[0]!.question, 'Why Postgres?');
  assert.ok(plan.every((q) => q.kind === 'technical'));
  assert.ok(plan.slice(1).every((q) => q.answer.length === 0));
});

test('a question already practised waits behind the ones that were not', () => {
  const plan = planRound('technical', 5, [prepared('Old one?', 'technical'), prepared('New one?', 'technical')], new Set([questionKeyOf('Old one?')]), 'en');
  assert.equal(plan[0]!.question, 'New one?');
  assert.ok(plan.every((q) => q.question !== 'Old one?'));
});

test('every length of every round has its questions, none twice, even when all were practised', () => {
  for (const language of SPOKEN) for (const round of INTERVIEWS) {
    const all = planRound(round, 20, [], NONE, language);
    assert.equal(all.length, 8);
    const again = planRound(round, 20, [], new Set(all.map((q) => questionKeyOf(q.question))), language);
    assert.equal(new Set(again.map((q) => q.question)).size, 8);
    assert.equal(planRound(round, 5, [], NONE, language).length, 2);
  }
});

test('the stage chooses the round to offer; without one, the least practised does', () => {
  assert.equal(suggestRound('screen', []), 'recruiter');
  assert.equal(suggestRound('tech', ['technical']), 'technical');
  assert.equal(suggestRound(null, []), 'recruiter');
  assert.equal(suggestRound('onsite', ['recruiter']), 'behavioral');
});

test('a length nobody offers is ten minutes', () => {
  assert.equal(roundMinutes('5'), 5);
  assert.equal(roundMinutes('600'), 10);
  assert.equal(roundMinutes(undefined), 10);
});
