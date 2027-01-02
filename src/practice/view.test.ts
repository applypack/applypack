import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrepQuestion } from '../interview/prompts';
import type { AnswerMarks } from './anchor';
import type { Level, PartKey } from './rubric';
import { changedParts, groupAttempts, partsShown, questionKeyOf, type Attempt } from './view';

function marks(levels: [PartKey, Level | null][]): AnswerMarks {
  return { parts: levels.map(([part, level]) => ({ part, level, quote: null, note: '' })), change: '', worked: null, said: [], leftOut: [], claims: [], unbacked: [] };
}

function attempt(id: number, question: string, minute: number): Attempt {
  return { id, questionKey: questionKeyOf(question), question, kind: 'behavioral', language: 'en', answer: 'a', heard: null, speech: null, sessionId: null, turns: null, marks: null, objection: null, createdAt: new Date(Date.UTC(2027, 0, 1, 10, minute)) };
}

const question = (text: string): PrepQuestion => ({ kind: 'behavioral', question: text, why: '', answer: [], based_on: [], missing: null, unbacked: [], posted: [] });

test('a question keeps its key across case and spacing', () => {
  assert.equal(questionKeyOf('Why  this role?'), questionKeyOf(' why this Role? '));
  assert.notEqual(questionKeyOf('Why this role?'), questionKeyOf('Why this company?'));
});

test('attempts sit under their question newest first; the rest belong to an earlier preparation', () => {
  const groups = groupAttempts([question('Why this role?')], [attempt(1, 'Why this role?', 0), attempt(2, 'Tell me about a failure.', 1), attempt(3, 'why this role?', 2)]);
  assert.deepEqual(groups.byQuestion.get(questionKeyOf('Why this role?'))?.map((a) => a.id), [3, 1]);
  assert.deepEqual(groups.earlier.map((a) => a.id), [2]);
});

test('a part is shown above Missing with words behind it', () => {
  assert.deepEqual(partsShown(marks([['episode', 2], ['own_part', 0], ['result', null], ['answers_question', 1]])), { shown: 2, of: 4 });
});

test('what changed between two checks, in the later one\'s order', () => {
  const before = marks([['episode', 2], ['own_part', 1], ['result', 0], ['answers_question', null]]);
  const after = marks([['episode', 2], ['own_part', 3], ['result', null], ['answers_question', 2]]);
  assert.deepEqual(changedParts(before, after), [
    { part: 'own_part', from: 1, to: 3 },
    { part: 'result', from: 0, to: null },
    { part: 'answers_question', from: null, to: 2 },
  ]);
  assert.deepEqual(changedParts(before, before), []);
});

test('a round’s own question is not listed among the earlier ones: its report shows it', () => {
  const groups = groupAttempts([], [{ ...attempt(1, 'Asked in a round?', 0), sessionId: 4 }, attempt(2, 'Asked on the page?', 1)]);
  assert.deepEqual(groups.earlier.map((a) => a.id), [2]);
});
