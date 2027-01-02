import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownQuestions, readQuestionLines } from './real-questions';
import { bareQuestion, planRound } from './rounds';

test('a question is a line, whatever stands in front of it, and the same one is kept once', () => {
  assert.deepEqual(readQuestionLines('1. Why us?\n\n- How do you test?\n•  why  us?\n2) Чому Kafka?\n---\n3.5 years of what?'), ['Why us?', 'How do you test?', 'Чому Kafka?', '3.5 years of what?']);
  assert.equal(readQuestionLines(Array.from({ length: 50 }, (_, i) => `Question number ${i}?`).join('\n')).length, 30);
});

test('what was really asked for this job comes first, then what was prepared, then what another job asked', () => {
  const prepared = [{ ...bareQuestion({ kind: 'technical', question: 'Why Kafka?' }), answer: ['Replays.'] }];
  const own = ownQuestions([{ kind: 'technical', question: 'How do you test?' }], prepared, [
    { kind: 'technical', question: 'What is an index?' },
    { kind: 'about_you', question: 'Why Acme?' },
  ]);
  assert.deepEqual(own.map((q) => q.question), ['How do you test?', 'Why Kafka?', 'What is an index?']);
  assert.deepEqual(planRound('technical', 5, own, new Set(), 'en').map((q) => q.question), ['How do you test?', 'Why Kafka?']);
});

test('a question both asked and prepared keeps its points and is asked once', () => {
  const prepared = [{ ...bareQuestion({ kind: 'technical', question: 'Why Kafka?' }), answer: ['Replays.'] }];
  const plan = planRound('technical', 5, ownQuestions([{ kind: 'technical', question: 'why kafka?' }], prepared, []), new Set(), 'en');
  assert.deepEqual(plan[0]!.answer, ['Replays.']);
  assert.equal(plan.filter((q) => /kafka/i.test(q.question)).length, 1);
});
