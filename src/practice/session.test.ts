import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrepQuestion } from '../interview/prompts';
import { askedNow, cameLater, joinSpans, readTurns, wordsSaid, type RoundState } from './session';

const question = (q: string): PrepQuestion => ({ kind: 'behavioral', question: q, why: '', answer: [], based_on: [], missing: null, unbacked: [], posted: [] });
const ROUND: RoundState = { round: 'behavioral', language: 'en', questions: [question('First?'), question('Second?')], topic: 0, turns: null };

test('a round opens with a greeting, bridges to the next question and closes', () => {
  const first = askedNow(ROUND);
  assert.ok(first.say.startsWith('Hello') && first.say.endsWith('First?'));
  assert.deepEqual([first.question, first.topic, first.turn], ['First?', 0, 0]);
  assert.equal(askedNow({ ...ROUND, topic: 1 }).say, 'Thank you. Second?');
  assert.equal(askedNow({ ...ROUND, topic: 2 }).question, null);
});

test('a round speaks the language it was started in, follow-ups too', () => {
  const uk = { ...ROUND, language: 'uk' as const };
  assert.match(askedNow(uk).say, /^Вітаю.+First\?$/);
  assert.equal(askedNow({ ...uk, turns: [{ asked: null, text: 'Ми це полагодили.' }] }).question, 'Можете розповісти про це трохи докладніше?');
  assert.match(askedNow({ ...uk, topic: 2 }).say, /Дякую/);
});

test('an answer that leaves something out is followed up, and names the turn it waits for', () => {
  const asked = askedNow({ ...ROUND, turns: [{ asked: null, text: 'We fixed it.' }] });
  assert.equal(asked.question, 'Could you tell me a bit more about that?');
  assert.deepEqual([asked.topic, asked.turn], [0, 1]);
});

test('the words kept are the person’s alone', () => {
  assert.equal(wordsSaid([{ asked: null, text: 'One.' }, { asked: 'result', text: 'Two.' }]), 'One.\n\nTwo.');
});

test('stored turns are read back, and anything else reads as none', () => {
  assert.deepEqual(readTurns([{ asked: 'result', text: 'x' }]), [{ asked: 'result', text: 'x' }]);
  assert.equal(readTurns([{ asked: 'nonsense', text: 'x' }]), null);
  assert.equal(readTurns([]), null);
  assert.equal(readTurns(null), null);
});

test('a second recording starts where the first one ended: waiting for the question is no pause of the person’s', () => {
  const spans = joinSpans([{ from: 500, to: 2000 }], [{ from: 300, to: 900 }, { from: 1200, to: 1500 }]);
  assert.deepEqual(spans, [
    { from: 500, to: 2000 },
    { from: 2000, to: 2600 },
    { from: 2900, to: 3200 },
  ]);
  assert.equal(joinSpans(null, null), null);
});

test('what was said only after a follow-up is told apart from what came by itself', () => {
  const turns = [
    { asked: null, text: 'We moved the queue to Kafka.' },
    { asked: 'own_part' as const, text: 'I wrote the consumer myself.' },
  ];
  assert.equal(cameLater('I wrote the consumer', turns), true);
  assert.equal(cameLater('moved the queue', turns), false);
  assert.equal(cameLater('I wrote the consumer', null), false);
  assert.equal(cameLater(null, turns), false);
});
