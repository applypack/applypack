import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnswerMarks } from './anchor';
import { habitsOf, skillsOf, warmUp, type MarkedAnswer } from './progress';
import { commonQuestions } from './rounds';
import type { Level, PartKey } from './rubric';
import { questionKeyOf } from './view';

const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 1);

function answer(id: number, day: number, question: string, levels: Partial<Record<PartKey, Level | null>>, over: Partial<MarkedAnswer> = {}): MarkedAnswer {
  const parts = Object.entries(levels).map(([part, level]) => ({ part: part as PartKey, level, quote: level ? 'it fell by half' : null, note: '' }));
  const marks: AnswerMarks = { parts, change: '', worked: null, said: [], leftOut: [], claims: [], unbacked: [] };
  return { id, jobId: 1, sessionId: null, questionKey: questionKeyOf(question), turns: null, open: false, marks, createdAt: new Date(START + day * DAY), ...over };
}

test('a habit is named from three answers on, and says how many were weak', () => {
  const two = [answer(1, 0, 'A?', { result: 0 }), answer(2, 1, 'B?', { result: 1 })];
  assert.deepEqual(habitsOf(skillsOf(two)), { weak: [], holds: [] });
  const { weak, holds } = habitsOf(skillsOf([...two, answer(3, 2, 'C?', { result: 2, episode: 3 }), answer(4, 3, 'D?', { episode: 2 }), answer(5, 4, 'E?', { episode: 2 })]));
  assert.deepEqual(weak.map((s) => [s.part, s.weak, s.of, s.lastWeak?.id]), [['result', 2, 3, 2]]);
  assert.deepEqual(holds.map((s) => s.part), ['episode']);
});

test('what was said only once asked for is no proof of the skill', () => {
  const turns = [{ asked: null, text: 'We made it faster.' }, { asked: 'result' as const, text: 'Well, it fell by half.' }];
  const [skill] = skillsOf([answer(1, 0, 'A?', { result: 3 }, { turns })]);
  assert.equal(skill!.weak, 1);
});

test('the same question again within a week is a second try and counts for nothing; a mark not shown says nothing', () => {
  const [skill] = skillsOf([answer(1, 0, 'A?', { result: 0 }), answer(2, 0.1, 'A?', { result: 3 }), answer(3, 9, 'a? ', { result: 3 }), answer(4, 9, 'B?', { result: null })]);
  assert.deepEqual([skill!.of, skill!.weak], [2, 1]);
});

test('two good answers running move a skill a step on, a weak one back to the first', () => {
  const good = [0, 1, 2, 3].map((day) => answer(day, day, `Q${day}?`, { result: 2 }));
  const due = (answers: MarkedAnswer[], last: number) => (skillsOf(answers)[0]!.due.getTime() - START) / DAY - last;
  assert.equal(due(good.slice(0, 1), 0), 1);
  assert.equal(due(good.slice(0, 2), 1), 3);
  assert.equal(due(good, 3), 7);
  assert.equal(due([...good, answer(9, 4, 'Weak?', { result: 1 })], 4), 1);
});

test('a habit is counted over the latest ten answers', () => {
  const answers = Array.from({ length: 20 }, (_, i) => answer(i, i, `Q${i}?`, { result: i < 10 ? 0 : 2 }));
  assert.deepEqual(habitsOf(skillsOf(answers)).weak, []);
});

test('a warm-up asks three common questions, the kind most due first and the one asked longest ago', () => {
  const behavioral = commonQuestions('behavioral', 'en').map((q) => q.question);
  const answers = [answer(1, 0, behavioral[0]!, { result: 0 }), answer(2, 20, 'Ours?', { mechanism: 2 })];
  const asked = warmUp(skillsOf(answers), answers, 'en');
  assert.deepEqual(asked.map((q) => q.kind), ['behavioral', 'technical', 'behavioral']);
  assert.ok(!asked.some((q) => q.question === behavioral[0]));
  assert.equal(new Set(asked.map((q) => q.question)).size, 3);
  assert.deepEqual(warmUp([], [], 'en'), []);
});

test('practised every day, a question still counts once a week, so a skill mended since is no longer named', () => {
  const answers = Array.from({ length: 60 }, (_, day) => [0, 1, 2].map((q) => answer(day * 3 + q, day, `Q${q}?`, { result: day < 7 ? 0 : 3 }))).flat();
  const { weak, holds } = habitsOf(skillsOf(answers));
  assert.deepEqual([weak.length, holds.map((s) => s.part)], [0, ['result']]);
});

test('questions about the person and about the company are one line of a warm-up', () => {
  const answers = [answer(1, 0, 'A?', { result: 0, answers_question: 2 })];
  assert.deepEqual(warmUp(skillsOf(answers), answers, 'en').map((q) => q.kind).filter((k) => k === 'behavioral').length, 2);
});

test('the answer a habit points at is one there is a page to read on', () => {
  const [skill] = skillsOf([answer(1, 0, 'A?', { result: 0 }, { sessionId: 1 }), answer(2, 1, 'B?', { result: 0 }, { sessionId: 2, open: true })]);
  assert.deepEqual([skill!.weak, skill!.lastWeak?.id], [2, 1]);
});
